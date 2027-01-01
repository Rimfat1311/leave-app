import asyncio
import logging
import os
from pathlib import Path
import re
import uuid
from fastapi import HTTPException, UploadFile
from app.core.config import settings

logger = logging.getLogger("storage_service")

ALLOWED_UPLOAD_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".doc", ".docx"}
MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB

_MAGIC_SIGNATURES: dict[str, tuple[bytes, ...]] = {
    ".pdf": (b"%PDF-",),
    ".png": (b"\x89PNG\r\n\x1a\n",),
    ".jpg": (b"\xff\xd8\xff",),
    ".jpeg": (b"\xff\xd8\xff",),
    ".doc": (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1",),
    ".docx": (b"PK\x03\x04", b"PK\x05\x06"),
}


def _safe_local_path(stored_filename: str, explicit_path: str | None = None) -> Path:
    base_dir = Path(settings.UPLOAD_DIR).resolve()
    base_dir.mkdir(parents=True, exist_ok=True)
    candidate = Path(explicit_path).resolve() if explicit_path else (base_dir / os.path.basename(stored_filename)).resolve()
    if not candidate.is_relative_to(base_dir):
        raise HTTPException(status_code=400, detail="Invalid storage file path")
    return candidate


async def read_and_validate_upload(file: UploadFile) -> tuple[str, str, bytes]:
    """
    Validates extension, streaming file size (<= 10 MB), and magic-byte content signature.
    Returns (raw_original_name, safe_sanitized_name, file_bytes).
    """
    raw_name = os.path.basename(file.filename or "document")
    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", raw_name)
    _, ext = os.path.splitext(safe_name)
    ext_lower = ext.lower()

    if ext_lower not in ALLOWED_UPLOAD_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_UPLOAD_EXTENSIONS))}",
        )

    chunks: list[bytes] = []
    total_size = 0
    while True:
        chunk = await file.read(64 * 1024)
        if not chunk:
            break
        total_size += len(chunk)
        if total_size > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=400, detail="File exceeds maximum allowed size of 10MB")
        chunks.append(chunk)

    content = b"".join(chunks)
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    expected_sigs = _MAGIC_SIGNATURES.get(ext_lower, ())
    if expected_sigs and not any(content.startswith(sig) for sig in expected_sigs):
        raise HTTPException(
            status_code=400,
            detail=f"File content does not match declared '{ext_lower}' file format.",
        )

    return raw_name, safe_name, content


def _get_s3_client():
    import boto3

    kwargs: dict = {
        "aws_access_key_id": settings.S3_ACCESS_KEY_ID,
        "aws_secret_access_key": settings.S3_SECRET_ACCESS_KEY,
        "region_name": settings.S3_REGION or "auto",
    }
    if settings.S3_ENDPOINT_URL:
        kwargs["endpoint_url"] = settings.S3_ENDPOINT_URL
    return boto3.client("s3", **kwargs)


def _s3_put_sync(key: str, content: bytes, mime_type: str) -> None:
    client = _get_s3_client()
    client.put_object(
        Bucket=settings.S3_BUCKET_NAME,
        Key=key,
        Body=content,
        ContentType=mime_type or "application/octet-stream",
    )


def _s3_get_sync(key: str) -> bytes:
    client = _get_s3_client()
    resp = client.get_object(Bucket=settings.S3_BUCKET_NAME, Key=key)
    return resp["Body"].read()


def _s3_delete_sync(key: str) -> None:
    client = _get_s3_client()
    client.delete_object(Bucket=settings.S3_BUCKET_NAME, Key=key)


async def save_document_bytes(
    application_id: uuid.UUID,
    safe_name: str,
    content: bytes,
    mime_type: str,
) -> tuple[str, str, str, str]:
    """
    Persists document bytes to the configured durable storage backend.
    Returns (stored_filename, storage_backend, storage_key, file_path).
    """
    backend = (settings.STORAGE_BACKEND or "local").strip().lower()
    if settings.is_production and backend not in ("s3", "local_persistent"):
        raise HTTPException(
            status_code=503,
            detail="Document storage is not configured for production (set STORAGE_BACKEND=s3 or local_persistent).",
        )

    stored_filename = f"{application_id}_{uuid.uuid4().hex[:8]}_{safe_name}"

    if backend == "s3":
        if not (settings.S3_BUCKET_NAME and settings.S3_ACCESS_KEY_ID and settings.S3_SECRET_ACCESS_KEY):
            raise HTTPException(status_code=503, detail="Object storage credentials are not configured.")
        prefix = (settings.S3_KEY_PREFIX or "leave-documents").strip("/")
        storage_key = f"{prefix}/{stored_filename}" if prefix else stored_filename
        try:
            await asyncio.to_thread(_s3_put_sync, storage_key, content, mime_type)
        except Exception as exc:
            logger.warning("Object storage upload failed cleanly: %s", type(exc).__name__)
            raise HTTPException(status_code=503, detail="Document storage service temporarily unavailable.")
        return stored_filename, "s3", storage_key, storage_key

    target_path = _safe_local_path(stored_filename)
    await asyncio.to_thread(target_path.write_bytes, content)
    return stored_filename, backend, stored_filename, str(target_path)


async def load_document_bytes(doc) -> bytes:
    """Retrieves confidential document bytes from the backing store after RBAC verification."""
    backend = (getattr(doc, "storage_backend", None) or "local").lower()
    if backend == "s3":
        key = getattr(doc, "storage_key", None) or doc.file_path
        if not key:
            raise HTTPException(status_code=404, detail="Stored object key not found")
        try:
            return await asyncio.to_thread(_s3_get_sync, key)
        except Exception:
            raise HTTPException(status_code=404, detail="Stored document could not be retrieved")

    path = _safe_local_path(doc.stored_filename, explicit_path=doc.file_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Stored file not found on disk")
    return await asyncio.to_thread(path.read_bytes)


async def delete_stored_document(storage_backend: str | None, storage_key: str | None, file_path: str | None) -> None:
    """Best-effort deletion of a stored document object or local file."""
    backend = (storage_backend or "local").lower()
    try:
        if backend == "s3" and (storage_key or file_path):
            await asyncio.to_thread(_s3_delete_sync, storage_key or file_path)
        elif file_path and os.path.isfile(file_path):
            await asyncio.to_thread(os.remove, file_path)
    except Exception:
        pass
