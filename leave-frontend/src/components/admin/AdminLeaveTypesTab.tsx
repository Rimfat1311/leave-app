import React, { useEffect, useState } from 'react';
import { leaveService } from '../../services/api';
import type { LeaveType } from '../../types';

interface AdminLeaveTypesTabProps {
  refreshTrigger: number;
}

export const AdminLeaveTypesTab: React.FC<AdminLeaveTypesTabProps> = ({ refreshTrigger }) => {
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);

  useEffect(() => {
    leaveService
      .getLeaveTypes()
      .then(setLeaveTypes)
      .catch((e) => console.error(e));
  }, [refreshTrigger]);

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
      <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
      <div className="p-4 sm:p-6 border-b border-slate-100">
        <h3 className="text-base font-bold text-slate-900">Leave Policies & Allocation Rules</h3>
        <p className="text-xs text-slate-500 mt-0.5">
          Standard entitlement policies, attachment requirements, and multi-tier approval rules.
        </p>
      </div>

      <div className="w-full overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100">
            <tr>
              <th className="px-4 py-3.5">Code</th>
              <th className="px-4 py-3.5">Name</th>
              <th className="px-4 py-3.5">Annual Days</th>
              <th className="px-4 py-3.5">Type</th>
              <th className="px-4 py-3.5">Attachment Rule</th>
              <th className="px-4 py-3.5">Approval Flow</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
            {leaveTypes.map((lt) => (
              <tr key={lt.id} className="hover:bg-slate-50">
                <td className="px-4 py-3.5 font-mono font-bold text-red-600 whitespace-nowrap">{lt.code}</td>
                <td className="px-4 py-3.5 font-bold text-slate-900">{lt.name}</td>
                <td className="px-4 py-3.5 font-extrabold text-slate-800 whitespace-nowrap">
                  {lt.annual_days} days
                </td>
                <td className="px-4 py-3.5 whitespace-nowrap">
                  <span className="rounded bg-emerald-50 text-emerald-800 px-2 py-0.5 text-[10px] font-bold">
                    {lt.is_paid ? 'PAID' : 'UNPAID'}
                  </span>
                </td>
                <td className="px-4 py-3.5 text-slate-600">
                  {lt.requires_attachment ? 'Mandatory Proof' : 'Optional'}
                </td>
                <td className="px-4 py-3.5 text-slate-600">
                  {lt.requires_admin_final_approval ? 'Supervisor + HR Admin' : 'Supervisor Only'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
