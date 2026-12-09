import React, { useState } from 'react';
import { ShieldAlert, Layers, Code2, Package } from 'lucide-react';
import type { ParsedManifest } from '../types/apk';

interface ManifestPanelProps {
  manifest: ParsedManifest | null;
}

const COMPONENT_TYPE_AR: Record<string, string> = {
  activity: 'نشاط (Activity)',
  service: 'خدمة (Service)',
  receiver: 'مستقبل بث (Receiver)',
  provider: 'مزود محتوى (Provider)',
};

export const ManifestPanel: React.FC<ManifestPanelProps> = ({ manifest }) => {
  const [showRawXml, setShowRawXml] = useState(false);

  if (!manifest) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
          لم يتم العثور على ملف AndroidManifest.xml أو تعذر قراءته داخل هذه الحزمة.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Package Overview */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Package className="h-4 w-4 text-teal-600 dark:text-teal-400" />
            <span>اسم الحزمة (Package)</span>
          </div>
          <p dir="ltr" className="mt-1.5 truncate text-right font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
            {manifest.packageName}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">الإصدار (Version)</p>
          <p dir="ltr" className="mt-1.5 text-right font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {manifest.versionName} ({manifest.versionCode})
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">مستوى SDK (Min / Target)</p>
          <p className="mt-1.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            API {manifest.minSdkVersion} / {manifest.targetSdkVersion}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">إحصاءات البيان</p>
          <p className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {manifest.permissions.length} صلاحية · {manifest.components.length} مكوّن
          </p>
        </div>
      </div>

      {/* Permissions Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              الصلاحيات المطلوبة ({manifest.permissions.length})
            </h3>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {manifest.isBinaryAxml ? 'تم فك التشفير من AXML الثنائي' : 'XML نصي'}
          </span>
        </div>

        {manifest.permissions.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            لا توجد صلاحيات معلنة في AndroidManifest.xml.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">المعرّف التقني</th>
                  <th className="px-4 py-2.5 font-medium">الغرض بالعربية</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {manifest.permissions.map((perm) => (
                  <tr key={perm.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td dir="ltr" className="px-4 py-2.5 text-right font-mono text-slate-800 dark:text-slate-200">
                      {perm.name}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                      {perm.descriptionArabic}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Components (Activities, Services, Receivers, Providers) */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-teal-600 dark:text-teal-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              الأنشطة والمكونات ({manifest.components.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowRawXml((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>{showRawXml ? 'إخفاء XML الكامل' : 'عرض XML الكامل'}</span>
          </button>
        </div>

        {manifest.components.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            لم يتم رصد أنشطة أو مكونات مسجلة.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">النوع</th>
                  <th className="px-4 py-2.5 font-medium">الاسم البرمجي</th>
                  <th className="px-4 py-2.5 font-medium">الخصائص</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {manifest.components.map((comp, idx) => (
                  <tr key={`${comp.type}:${comp.name}:${idx}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {COMPONENT_TYPE_AR[comp.type] || comp.type}
                    </td>
                    <td dir="ltr" className="px-4 py-2.5 text-right font-mono text-slate-900 dark:text-slate-100">
                      {comp.name}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
                      {[
                        comp.isLauncher ? 'شاشة البداية (Launcher)' : null,
                        comp.exported ? `exported=${comp.exported}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {showRawXml && (
          <pre
            dir="ltr"
            className="max-h-96 overflow-auto border-t border-slate-200 bg-slate-50 p-4 text-left font-mono text-xs leading-6 text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
          >
            {manifest.rawXml}
          </pre>
        )}
      </div>
    </div>
  );
};
