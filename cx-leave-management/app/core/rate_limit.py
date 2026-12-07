from collections import defaultdict, deque
from threading import Lock
import time
from fastapi import HTTPException, Request, status
from app.core.config import settings


class SlidingWindowRateLimiter:
    """In-memory per-key sliding-window rate limiter for authentication endpoints."""

    def __init__(self, window_seconds: int = 60) -> None:
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check(self, key: str, max_requests: int) -> None:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            bucket = self._hits[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= max_requests:
                retry_after = max(1, int(self.window_seconds - (now - bucket[0])))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many authentication attempts. Please try again shortly.",
                    headers={"Retry-After": str(retry_after)},
                )
            bucket.append(now)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


auth_rate_limiter = SlidingWindowRateLimiter(window_seconds=60)


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


async def enforce_auth_rate_limit(request: Request) -> None:
    """FastAPI dependency enforcing rate limits on login and token refresh endpoints."""
    if settings.is_testing:
        return
    ip = get_client_ip(request)
    key = f"{request.url.path}:{ip}"
    auth_rate_limiter.check(key, max_requests=max(1, settings.AUTH_RATE_LIMIT_PER_MINUTE))
