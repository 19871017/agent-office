import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Brain, Plus, Trash2, X } from 'lucide-react';
import { useOfficeStore } from '../store/useOfficeStore';
import {
  SPRING_CONFIG,
  formatRelativeTime,
  getPlanStatusMeta,
} from '../utils/format';

/**
 * 左侧滑出抽屉：历史工作会话管理 + 项目长期记忆（project_memories）
 */
export const HistoryDrawer: React.FC = () => {
  const open = useOfficeStore((s) => s.historyDrawerOpen);
  const sessions = useOfficeStore((s) => s.sessions);
  const activeSession = useOfficeStore((s) => s.activeSession);
  const memories = useOfficeStore((s) => s.memories);
  const workspacePath = useOfficeStore((s) => s.workspacePath);

  const setHistoryDrawerOpen = useOfficeStore((s) => s.setHistoryDrawerOpen);
  const createSession = useOfficeStore((s) => s.createSession);
  const switchSession = useOfficeStore((s) => s.switchSession);
  const deleteSession = useOfficeStore((s) => s.deleteSession);
  const deleteMemory = useOfficeStore((s) => s.deleteMemory);

  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await createSession({
        title: newTitle.trim() || undefined,
        workspacePath: workspacePath || undefined,
      });
      setNewTitle('');
    } finally {
      setCreating(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setHistoryDrawerOpen(false)}
            className="fixed inset-0 top-[48px] bg-ao-scrim z-30"
          />

          <motion.aside
            initial={{ x: -320, opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -320, opacity: 0.6 }}
            transition={SPRING_CONFIG}
            className="fixed left-0 top-[48px] bottom-0 w-[312px] bg-ao-glass backdrop-blur-md border-r border-ao-hairline shadow-ao-card z-40 flex flex-col"
          >
            {/* 抽屉头部 */}
            <div className="px-3.5 py-2.5 border-b border-ao-hairline flex items-center justify-between">
              <span className="text-[12px] font-medium text-ao-primary tracking-wide">
                工作记录与项目记忆
              </span>
              <button
                type="button"
                aria-label="关闭历史抽屉"
                onClick={() => setHistoryDrawerOpen(false)}
                className="p-1 text-ao-muted hover:text-ao-primary rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 新建会话栏 */}
            <form
              onSubmit={handleCreate}
              className="p-3 border-b border-ao-hairline flex items-center gap-1.5"
            >
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="输入新会话名称（可选）"
                className="flex-1 h-7 px-2.5 rounded-md bg-ao-canvas border border-ao-hairline focus:border-ao-strong outline-none text-[12px] text-ao-primary placeholder:text-ao-muted"
              />
              <button
                type="submit"
                disabled={creating}
                className="h-7 px-2.5 rounded-md bg-ao-elevated hover:bg-ao-active border border-ao-hairline text-[12px] text-ao-primary flex items-center gap-1 shrink-0 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新建</span>
              </button>
            </form>

            {/* 历史会话列表 */}
            <div className="flex-1 overflow-y-auto divide-y divide-ao-hairline">
              <div className="p-3">
                <div className="text-[11px] font-medium text-ao-muted mb-2 flex items-center justify-between">
                  <span>历史会话</span>
                  <span className="font-mono-tabular">{sessions.length}</span>
                </div>
                <div className="space-y-1">
                  {sessions.map((s) => {
                    const isActive = s.id === activeSession?.id;
                    const meta = getPlanStatusMeta(s.planStatus);
                    return (
                      <div
                        key={s.id}
                        className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-md border transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-ao-elevated border-ao-strong'
                            : 'bg-transparent border-transparent hover:bg-ao-hover hover:border-ao-hairline'
                        }`}
                        onClick={() => void switchSession(s.id)}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: meta.color }}
                            />
                            <span className="text-[12px] font-medium text-ao-primary truncate">
                              {s.title || '未命名会话'}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-[10.5px] text-ao-muted font-mono-tabular">
                            <span>{Math.round(s.progress)}%</span>
                            <span>·</span>
                            <span>{meta.label}</span>
                            <span>·</span>
                            <span>{formatRelativeTime(s.updatedAt)}</span>
                          </div>
                        </div>

                        <button
                          type="button"
                          aria-label={`删除会话 ${s.title || '未命名会话'}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteSession(s.id);
                          }}
                          title="删除该会话"
                          className="opacity-0 group-hover:opacity-100 p-1 text-ao-muted hover:text-red-500 transition-opacity cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 项目长期记忆区域 */}
              <div className="p-3">
                <div className="text-[11px] font-medium text-ao-muted mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Brain className="w-3.5 h-3.5 text-ao-secondary" />
                    项目长期记忆
                  </span>
                  <span className="font-mono-tabular">{memories.length}</span>
                </div>

                {memories.length === 0 ? (
                  <div className="text-[11.5px] text-ao-muted py-3 border border-dashed border-ao-hairline rounded-md text-center">
                    任务验收通过后将自动沉淀规范记忆
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {memories.map((mem) => (
                      <div
                        key={mem.id}
                        className="group p-2 rounded-md bg-ao-canvas border border-ao-hairline flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-[11.5px] text-ao-secondary leading-relaxed break-words">
                            {mem.ruleSummary}
                          </p>
                          <span className="block mt-1 text-[10px] text-ao-muted font-mono-tabular">
                            {formatRelativeTime(mem.updatedAt)}
                          </span>
                        </div>
                        <button
                          type="button"
                          aria-label="移除该记忆条目"
                          onClick={() => void deleteMemory(mem.id)}
                          title="移除该记忆条目"
                          className="opacity-0 group-hover:opacity-100 p-1 text-ao-muted hover:text-red-500 shrink-0 transition-opacity cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
};
