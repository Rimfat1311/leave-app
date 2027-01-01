import React, { useEffect, useState } from 'react';
import { leaveService } from '../../services/api';
import type { AuditLog } from '../../types';

interface AdminAuditLogsTabProps {
  refreshTrigger: number;
}

export const AdminAuditLogsTab: React.FC<AdminAuditLogsTabProps> = ({ refreshTrigger }) => {
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  useEffect(() => {
    leaveService
      .getAuditLogs(50)
      .then(setAuditLogs)
      .catch((e) => console.error(e));
  }, [refreshTrigger]);

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
      <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
      <div className="p-4 sm:p-6 border-b border-slate-100">
        <h3 className="text-base font-bold text-slate-900">System Audit Trail</h3>
        <p className="text-xs text-slate-500 mt-0.5">
          Immutable ledger of all application submissions, approvals, rejections, and balance adjustments.
        </p>
      </div>

      <div className="md:hidden divide-y divide-slate-100">
        {auditLogs.map((log) => (
          <div key={log.id} className="p-4 space-y-2 hover:bg-slate-50/70 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-800">
                {log.action_label || log.action.replace(/_/g, ' ')}
              </span>
              <span className="text-[11px] text-slate-500">
                {new Date(log.created_at).toLocaleString()}
              </span>
            </div>
            <div className="font-semibold text-slate-900 break-words">
              {log.entity_label || log.entity_name}
              <span className="ml-2 text-[10px] font-medium text-slate-500 uppercase">
                ({log.entity_type_label || log.entity_name})
              </span>
            </div>
            <p className="text-slate-600 leading-relaxed break-words">
              {log.summary || 'Action recorded.'}
            </p>
            {log.actor_name && (
              <div className="text-[11px] text-slate-400">
                By: <span className="font-medium text-slate-600">{log.actor_name}</span>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="hidden md:block w-full overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100">
            <tr>
              <th className="px-4 py-3">Date & Performed By</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Affected Record</th>
              <th className="px-4 py-3">Summary</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
            {auditLogs.map((log) => (
              <tr key={log.id} className="hover:bg-slate-50 align-top">
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="text-[11px] font-semibold text-slate-700">
                    {new Date(log.created_at).toLocaleString()}
                  </div>
                  {log.actor_name && (
                    <div className="text-[11px] text-slate-500 mt-0.5">{log.actor_name}</div>
                  )}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-800">
                    {log.action_label || log.action.replace(/_/g, ' ')}
                  </span>
                </td>
                <td className="px-4 py-3 min-w-[180px]">
                  <div className="font-bold text-slate-900 break-words">
                    {log.entity_label || log.entity_name}
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mt-0.5">
                    {log.entity_type_label || log.entity_name}
                  </div>
                </td>
                <td className="px-4 py-3 text-slate-600 leading-relaxed break-words max-w-md">
                  {log.summary || 'Action recorded.'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
