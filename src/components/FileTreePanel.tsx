import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  Download,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  Lock,
  Plus,
  Search,
  Binary,
  CheckSquare,
  Square,
} from 'lucide-react';
import type { ApkEntry, FileCategory } from '../types/apk';
import { formatBytesArabic } from '../utils/fileAnalysis';

export type FilterType = 'all' | FileCategory | 'modified';

interface FileTreePanelProps {
  entries: Record<string, ApkEntry>;
  selectedPath: string | null;
  checkedPaths: Set<string>;
  searchQuery: string;
  filterType: FilterType;
  onSearchChange: (q: string) => void;
  onFilterChange: (f: FilterType) => void;
  onSelectFile: (path: string) => void;
  onToggleCheck: (path: string) => void;
  onDownloadSelectedZip: () => void;
  onAddNewFile: (filePath: string, content: string) => void;
}

interface TreeNode {
  name: string;
  fullPath: string;
  isFolder: boolean;
  children: TreeNode[];
  entry?: ApkEntry;
}

function getFileIcon(entry: ApkEntry) {
  if (entry.category === 'image') return <FileImage className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />;
  if (entry.category === 'json') return <FileJson className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />;
  if (entry.category === 'xml') return <FileCode2 className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />;
  if (entry.category === 'text') return <FileText className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />;
  return <Binary className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />;
}

function getTreeIndicator(entry: ApkEntry): {
  dotClass: string;
  label: string;
  tooltip: string;
} {
  if (entry.isSuspiciousEncrypted || entry.entropy >= 7.0) {
    return {
      dotClass: 'bg-amber-500',
      label: 'مشفّر/مضغوط',
      tooltip: `مضغوط أو مشفّر محتمل (إنتروبيا ${entry.entropy.toFixed(2)})`,
    };
  }
  if (entry.category === 'image') {
    return {
      dotClass: 'bg-sky-500',
      label: 'صورة',
      tooltip: 'ملف صورة',
    };
  }
  if (
    entry.category === 'text' ||
    entry.category === 'json' ||
    entry.category === 'xml' ||
    entry.magic.isLikelyText ||
    Boolean(entry.decodedXmlText)
  ) {
    return {
      dotClass: 'bg-emerald-500',
      label: 'نص',
      tooltip: entry.decodedXmlText ? 'نص XML مفكوك من AXML' : 'ملف نصي',
    };
  }
  return {
    dotClass: 'bg-slate-400',
    label: 'ثنائي',
    tooltip: 'ملف ثنائي',
  };
}

export const FileTreePanel: React.FC<FileTreePanelProps> = ({
  entries,
  selectedPath,
  checkedPaths,
  searchQuery,
  filterType,
  onSearchChange,
  onFilterChange,
  onSelectFile,
  onToggleCheck,
  onDownloadSelectedZip,
  onAddNewFile,
}) => {
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set(['assets', 'res', 'META-INF']));
  const [showNewFileBox, setShowNewFileBox] = useState(false);
  const [newFilePath, setNewFilePath] = useState('assets/custom_note.txt');

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = Object.values(entries);
    return list.filter((entry) => {
      if (filterType === 'modified' && !entry.isModified && !entry.isNew) return false;
      if (filterType !== 'all' && filterType !== 'modified' && entry.category !== filterType) return false;

      if (!q) return true;
      if (entry.path.toLowerCase().includes(q)) return true;

      // Also search inside text/JSON/XML/decoded-AXML contents
      if (entry.decodedXmlText && entry.decodedXmlText.toLowerCase().includes(q)) return true;
      if (entry.magic.isLikelyText && entry.size <= 512_000) {
        const text = new TextDecoder('utf-8', { fatal: false }).decode(entry.data);
        if (text.toLowerCase().includes(q)) return true;
      }
      return false;
    });
  }, [entries, searchQuery, filterType]);

  const tree = useMemo(() => {
    const root: TreeNode = { name: '', fullPath: '', isFolder: true, children: [] };

    for (const entry of filteredEntries) {
      const parts = entry.path.split('/');
      let curr = root;
      let builtPath = '';

      for (let i = 0; i < parts.length; i += 1) {
        const part = parts[i];
        builtPath = builtPath ? `${builtPath}/${part}` : part;
        const isLast = i === parts.length - 1;

        let child = curr.children.find((c) => c.name === part && c.isFolder === !isLast);
        if (!child) {
          child = {
            name: part,
            fullPath: builtPath,
            isFolder: !isLast,
            children: [],
            entry: isLast ? entry : undefined,
          };
          curr.children.push(child);
        }
        curr = child;
      }
    }

    const sortNodes = (nodes: TreeNode[]) => {
      nodes.sort((a, b) => {
        if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      for (const n of nodes) {
        if (n.isFolder) sortNodes(n.children);
      }
    };
    sortNodes(root.children);
    return root.children;
  }, [filteredEntries]);

  const toggleFolder = (folderPath: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const filterTabs: Array<{ id: FilterType; label: string }> = [
    { id: 'all', label: 'الكل' },
    { id: 'image', label: 'صور' },
    { id: 'text', label: 'نصوص' },
    { id: 'json', label: 'JSON' },
    { id: 'xml', label: 'XML' },
    { id: 'binary', label: 'ثنائي' },
    { id: 'modified', label: 'معدّلة' },
  ];

  const renderNode = (node: TreeNode, depth: number) => {
    if (node.isFolder) {
      const isSearching = searchQuery.trim().length > 0;
      const isOpen = isSearching || expandedFolders.has(node.fullPath);
      return (
        <div key={`dir:${node.fullPath}`}>
          <button
            type="button"
            onClick={() => toggleFolder(node.fullPath)}
            style={{ paddingRight: `${depth * 14 + 8}px` }}
            className="flex w-full items-center gap-1.5 rounded-lg py-1.5 pl-2 text-right text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/70"
          >
            {isOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            ) : (
              <ChevronLeft className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
            {isOpen ? (
              <FolderOpen className="h-4 w-4 shrink-0 text-amber-500" />
            ) : (
              <Folder className="h-4 w-4 shrink-0 text-amber-500" />
            )}
            <span dir="ltr" className="truncate font-mono">
              {node.name}
            </span>
          </button>
          {isOpen && <div>{node.children.map((ch) => renderNode(ch, depth + 1))}</div>}
        </div>
      );
    }

    const entry = node.entry!;
    const isSelected = selectedPath === entry.path;
    const isChecked = checkedPaths.has(entry.path);
    const indicator = getTreeIndicator(entry);

    return (
      <div
        key={`file:${entry.path}`}
        style={{ paddingRight: `${depth * 14 + 8}px` }}
        className={`group flex items-center justify-between gap-1.5 rounded-lg py-1.5 pl-2 transition-colors ${
          isSelected
            ? 'bg-teal-50 text-teal-950 dark:bg-teal-950/50 dark:text-teal-100'
            : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <button
            type="button"
            aria-label={`تحديد ${entry.name}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleCheck(entry.path);
            }}
            className="shrink-0 text-slate-400 hover:text-teal-600 dark:hover:text-teal-400"
          >
            {isChecked ? (
              <CheckSquare className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
            ) : (
              <Square className="h-3.5 w-3.5 opacity-60 group-hover:opacity-100" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSelectFile(entry.path)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-right"
          >
            <span
              title={indicator.tooltip}
              aria-label={indicator.label}
              className={`h-2 w-2 shrink-0 rounded-xs ${indicator.dotClass}`}
            />
            {getFileIcon(entry)}
            <span dir="ltr" className="truncate font-mono text-xs">
              {node.name}
            </span>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums">
          {entry.isSuspiciousEncrypted && (
            <span title="مشتبه بتشفيره أو ضغطه">
              <Lock className="h-3 w-3 text-amber-600 dark:text-amber-400" />
            </span>
          )}
          {(entry.isModified || entry.isNew) && (
            <span className="font-semibold text-teal-700 dark:text-teal-300">معدّل</span>
          )}
          <span className="hidden text-slate-400 sm:inline">{formatBytesArabic(entry.size)}</span>
        </div>
      </div>
    );
  };

  return (
    <aside className="flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* Search + Add */}
      <div className="space-y-2.5 border-b border-slate-200 p-3 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
            شجرة الملفات ({filteredEntries.length})
          </span>
          <button
            type="button"
            onClick={() => setShowNewFileBox((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>ملف جديد</span>
          </button>
        </div>

        {showNewFileBox && (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              dir="ltr"
              value={newFilePath}
              onChange={(e) => setNewFilePath(e.target.value)}
              placeholder="assets/file.txt"
              className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => {
                const clean = newFilePath.trim().replace(/^\/+/, '');
                if (clean) {
                  onAddNewFile(clean, '');
                  setShowNewFileBox(false);
                }
              }}
              className="rounded-lg bg-teal-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 whitespace-nowrap shrink-0"
            >
              إضافة
            </button>
          </div>
        )}

        <div className="relative">
          <Search className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="بحث في الأسماء والمحتوى..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-9 pl-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>

        {/* Interactive Filter Controls */}
        <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-950">
          {filterTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onFilterChange(tab.id)}
              className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                filterType === tab.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Multi-select download bar */}
      {checkedPaths.size > 0 && (
        <div className="flex items-center justify-between gap-2 border-b border-teal-200 bg-teal-50/80 px-3 py-2 text-xs text-teal-900 dark:border-teal-900/50 dark:bg-teal-950/40 dark:text-teal-200">
          <span className="tabular-nums">تم تحديد {checkedPaths.size} ملف</span>
          <button
            type="button"
            onClick={onDownloadSelectedZip}
            className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1 font-semibold text-white hover:bg-teal-700 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>تنزيل المحدد ZIP</span>
          </button>
        </div>
      )}

      {/* Tree list */}
      <div className="flex-1 overflow-y-auto p-2">
        {tree.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">
            لا توجد ملفات مطابقة لمعايير البحث أو التصفية.
          </div>
        ) : (
          tree.map((node) => renderNode(node, 0))
        )}
      </div>

      {/* Indicator Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-3 py-1.5 text-[10px] text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-xs bg-emerald-500" />
          <span>نص</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-xs bg-sky-500" />
          <span>صورة</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-xs bg-slate-400" />
          <span>ثنائي</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-xs bg-amber-500" />
          <span>مضغوط/مشفّر</span>
        </span>
      </div>
    </aside>
  );
};
