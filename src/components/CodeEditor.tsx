import React, { useState, useEffect, useRef, useMemo } from 'react';
import { 
  FileCode, 
  Cloud, 
  RotateCcw, 
  RotateCw, 
  RefreshCw, 
  AlertCircle, 
  Check, 
  AlertTriangle,
  XCircle,
  Sparkles
} from 'lucide-react';
import { UserPresence, SyntaxErrorInfo } from '../types';
import { PYTHON_KEYWORDS, PYTHON_BUILTINS } from '../constants/python';
import { highlightPythonCode, getErrorCharRange } from '../utils/syntaxHighlight';
import { validatePythonSyntax } from '../services/pyodide';
import { 
  getPythonAutocomplete, 
  AutocompleteItem, 
  AutocompleteResult 
} from '../utils/pythonAutocomplete';
import { AutocompletePopup } from './AutocompletePopup';

interface CodeEditorProps {
  code: string;
  onCodeChange: (newCode: string) => void;
  syncStatus: 'synced' | 'syncing' | 'offline';
  collaborators: Record<string, UserPresence>;
  currentUserId: string;
  onCursorMove: (pos: number) => void;
  onRunCode: () => void;
  isKicked: boolean;
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  code: rawCode,
  onCodeChange,
  syncStatus,
  collaborators,
  currentUserId,
  onCursorMove,
  onRunCode,
  isKicked
}) => {
  const code = typeof rawCode === 'string' ? rawCode : '';
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightLayerRef = useRef<HTMLPreElement>(null);
  const highlightContentRef = useRef<HTMLElement>(null);
  const cursorLayerRef = useRef<HTMLDivElement>(null);
  const lineNumbersRef = useRef<HTMLDivElement>(null);

  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const isUndoRedoRef = useRef(false);

  // Syntax error state from Python interpreter AST
  const [syntaxError, setSyntaxError] = useState<SyntaxErrorInfo | null>(null);
  const [isHoveringError, setIsHoveringError] = useState(false);

  // Autocomplete states
  const [autocompleteSuggestions, setAutocompleteSuggestions] = useState<AutocompleteItem[]>([]);
  const [activeAutoResult, setActiveAutoResult] = useState<AutocompleteResult | null>(null);
  const [selectedAutoIndex, setSelectedAutoIndex] = useState(0);
  const [autoBoxPos, setAutoBoxPos] = useState<{ top: number; left: number } | null>(null);
  const [isAutoMinimized, setIsAutoMinimized] = useState<boolean>(() => {
    try {
      return localStorage.getItem('python_autocomplete_minimized') === 'true';
    } catch {
      return false;
    }
  });

  const handleToggleMinimize = (min: boolean) => {
    setIsAutoMinimized(min);
    try {
      localStorage.setItem('python_autocomplete_minimized', String(min));
    } catch {
      // ignore
    }
  };

  const closeAutocomplete = () => {
    setAutoBoxPos(null);
    setAutocompleteSuggestions([]);
    setActiveAutoResult(null);
  };

  // Close autocomplete on click outside editor / popup
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent | TouchEvent) => {
      const target = e.target as HTMLElement;
      if (!target) return;
      if (!target.closest('#python-autocomplete-popup') && target !== textareaRef.current) {
        closeAutocomplete();
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
    };
  }, []);

  // Character width cache for cursor calculation
  const charWidth = 7.808; // 13px Fira Code metric
  const lineHeight = 22;

  // Real-time debounced Python syntax validation
  useEffect(() => {
    let isCurrent = true;
    const timeoutId = setTimeout(async () => {
      try {
        const error = await validatePythonSyntax(code);
        if (isCurrent) {
          setSyntaxError(error);
        }
      } catch (err) {
        if (isCurrent) {
          setSyntaxError(null);
        }
      }
    }, 160);

    return () => {
      isCurrent = false;
      clearTimeout(timeoutId);
    };
  }, [code]);

  // Render line numbers
  const lineCount = useMemo(() => {
    return Math.max(1, code.split('\n').length);
  }, [code]);

  // Jump cursor to syntax error location
  const handleJumpToError = () => {
    if (!syntaxError || !textareaRef.current) return;
    const lines = code.split('\n');
    let targetPos = 0;
    for (let i = 0; i < syntaxError.line - 1 && i < lines.length; i++) {
      targetPos += lines[i].length + 1;
    }
    targetPos += Math.max(0, Math.min((lines[syntaxError.line - 1] || '').length, (syntaxError.column || 1) - 1));
    
    textareaRef.current.setSelectionRange(targetPos, targetPos);
    textareaRef.current.focus();
    updateCursorTracking();
  };

  // Synchronize scrolling across layers
  const handleScroll = () => {
    if (!textareaRef.current) return;
    const { scrollTop, scrollLeft } = textareaRef.current;
    if (highlightLayerRef.current) {
      highlightLayerRef.current.scrollTop = scrollTop;
      highlightLayerRef.current.scrollLeft = scrollLeft;
    }
    if (cursorLayerRef.current) {
      cursorLayerRef.current.scrollTop = scrollTop;
      cursorLayerRef.current.scrollLeft = scrollLeft;
    }
    if (lineNumbersRef.current) {
      lineNumbersRef.current.scrollTop = scrollTop;
    }
    setAutoBoxPos(null);
  };

  const updateCursorTracking = () => {
    if (!textareaRef.current) return;
    const pos = textareaRef.current.selectionStart || 0;
    const textBefore = code.substring(0, pos);
    const lines = textBefore.split('\n');
    const line = lines.length;
    const col = lines[lines.length - 1].length + 1;
    setCursorPos({ line, col });
    onCursorMove(pos);
  };

  const triggerUndo = () => {
    if (undoStack.length === 0 || isKicked) return;
    isUndoRedoRef.current = true;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, code]);
    setUndoStack((u) => u.slice(0, -1));
    onCodeChange(prev);
    isUndoRedoRef.current = false;
  };

  const triggerRedo = () => {
    if (redoStack.length === 0 || isKicked) return;
    isUndoRedoRef.current = true;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, code]);
    setRedoStack((r) => r.slice(0, -1));
    onCodeChange(next);
    isUndoRedoRef.current = false;
  };

  // Autocomplete Trigger
  const checkAutocomplete = (currentText: string, selPos: number) => {
    const result = getPythonAutocomplete(currentText, selPos);

    if (!result || result.suggestions.length === 0) {
      setAutoBoxPos(null);
      setAutocompleteSuggestions([]);
      setActiveAutoResult(null);
      return;
    }

    setAutocompleteSuggestions(result.suggestions);
    setActiveAutoResult(result);
    setSelectedAutoIndex(0);

    const textBefore = currentText.substring(0, selPos);
    const lines = textBefore.split('\n');
    const lineIndex = lines.length - 1;
    const colIndex = lines[lines.length - 1].length;

    const scrollTop = textareaRef.current?.scrollTop || 0;
    const scrollLeft = textareaRef.current?.scrollLeft || 0;

    // Exact vertical metrics
    const lineTop = lineIndex * lineHeight + 8 - scrollTop;
    const lineBottom = (lineIndex + 1) * lineHeight + 8 - scrollTop;

    const containerHeight = textareaRef.current?.clientHeight || 400;
    const containerWidth = textareaRef.current?.clientWidth || 500;

    // Clearance buffer below the active text line so line text, caret, and descenders are totally unobstructed
    const belowClearance = 8;
    const estimatedPopupHeight = 180;
    let top = lineBottom + belowClearance;

    // If placing below would overflow the visible editor bottom, and there is space above the current line
    if (top + estimatedPopupHeight > containerHeight && lineTop - estimatedPopupHeight - belowClearance >= 4) {
      // Flip above the active line
      top = Math.max(4, lineTop - estimatedPopupHeight - belowClearance);
    } else {
      // Otherwise keep it below, guaranteeing it NEVER overlaps the active line
      top = Math.max(lineBottom + belowClearance, top);
    }

    // Horizontal positioning aligned to cursor column with bounds clamping
    const popupWidth = Math.min(280, containerWidth - 16);
    let left = colIndex * charWidth + 12 - scrollLeft;
    left = Math.max(8, Math.min(left, containerWidth - popupWidth - 8));

    setAutoBoxPos({ top, left });
  };

  const applyAutocomplete = (itemToApply: AutocompleteItem) => {
    if (!textareaRef.current || !activeAutoResult) return;
    const { replaceStart, replaceLength } = activeAutoResult;

    const newCode =
      code.substring(0, replaceStart) +
      itemToApply.insertText +
      code.substring(replaceStart + replaceLength);

    onCodeChange(newCode);

    setTimeout(() => {
      if (textareaRef.current) {
        const newPos = replaceStart + itemToApply.insertText.length;
        textareaRef.current.setSelectionRange(newPos, newPos);
        textareaRef.current.focus();
        updateCursorTracking();
      }
    }, 0);

    setAutoBoxPos(null);
    setAutocompleteSuggestions([]);
    setActiveAutoResult(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isKicked) return;
    const start = e.currentTarget.selectionStart;
    const end = e.currentTarget.selectionEnd;

    // Undo / Redo Shortcuts
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        triggerRedo();
      } else {
        triggerUndo();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      triggerRedo();
      return;
    }

    // Run code shortcut
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      onRunCode();
      return;
    }

    // Dismiss autocomplete when navigating cursor horizontally or jumping
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
      closeAutocomplete();
    }

    // Autocomplete Navigation
    if (autoBoxPos && autocompleteSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedAutoIndex((prev) => (prev + 1) % autocompleteSuggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedAutoIndex(
          (prev) => (prev - 1 + autocompleteSuggestions.length) % autocompleteSuggestions.length
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyAutocomplete(autocompleteSuggestions[selectedAutoIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeAutocomplete();
        return;
      }
    }

    // Record undo on delimiter
    if (e.key === ' ' || e.key === 'Enter' || e.key === 'Tab') {
      if (!isUndoRedoRef.current) {
        setUndoStack((u) => [...u.slice(-30), code]);
        setRedoStack([]);
      }
    }

    // Tab key indent (4 spaces)
    if (e.key === 'Tab') {
      e.preventDefault();
      const newCode = code.substring(0, start) + '    ' + code.substring(end);
      onCodeChange(newCode);
      setTimeout(() => {
        if (textareaRef.current) {
          textareaRef.current.setSelectionRange(start + 4, start + 4);
        }
      }, 0);
      return;
    }

    // Enter key auto indent
    if (e.key === 'Enter') {
      e.preventDefault();
      const currentLine = code.substring(0, start).split('\n').pop() || '';
      const matchIndent = currentLine.match(/^(\s*)/);
      let indent = matchIndent ? matchIndent[1] : '';

      if (currentLine.trim().endsWith(':')) {
        indent += '    ';
      }

      const newCode = code.substring(0, start) + '\n' + indent + code.substring(end);
      onCodeChange(newCode);

      setTimeout(() => {
        if (textareaRef.current) {
          const newPos = start + 1 + indent.length;
          textareaRef.current.setSelectionRange(newPos, newPos);
        }
      }, 0);
      setAutoBoxPos(null);
      return;
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (isKicked) return;
    const newCode = e.target.value;
    onCodeChange(newCode);
    updateCursorTracking();
    checkAutocomplete(newCode, e.target.selectionStart);
  };

  return (
    <div className="flex flex-col h-full w-full border-b md:border-b-0 md:border-r border-slate-800 bg-slate-950 min-h-0 flex-1 relative select-none overflow-hidden">
      {/* Code Tab & Action Toolbar */}
      <div className="bg-slate-900/90 px-3 py-1.5 border-b border-slate-800 flex justify-between items-center text-xs shrink-0 select-none">
        <div className="flex items-center space-x-2">
          <span className="text-slate-300 font-mono text-xs flex items-center gap-1.5 font-medium">
            <FileCode className="w-3.5 h-3.5 text-amber-400" /> main.py
          </span>
          <span className="text-[10px] text-slate-500">•</span>
          <span
            className={`text-[10px] flex items-center gap-1 ${
              syncStatus === 'syncing' ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {syncStatus === 'syncing' ? (
              <>
                <RefreshCw className="w-3 h-3 animate-spin" /> Syncing...
              </>
            ) : (
              <>
                <Cloud className="w-3 h-3" /> Synced
              </>
            )}
          </span>
        </div>

        {/* Undo / Redo Toolbar */}
        <div className="flex items-center space-x-1">
          <button
            onClick={triggerUndo}
            disabled={undoStack.length === 0}
            title="Undo (Ctrl+Z)"
            className="bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-300 px-2 py-0.5 rounded text-xs border border-slate-700 transition cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
          <button
            onClick={triggerRedo}
            disabled={redoStack.length === 0}
            title="Redo (Ctrl+Y)"
            className="bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-300 px-2 py-0.5 rounded text-xs border border-slate-700 transition cursor-pointer"
          >
            <RotateCw className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Editor & Line Numbers Area */}
      <div className="flex-1 flex relative overflow-hidden bg-[#0f111a]">
        {/* Line Numbers Column */}
        <div
          ref={lineNumbersRef}
          className="w-9 md:w-11 bg-[#0a0c12] py-2 text-right pr-2 select-none text-slate-600 code-font text-[13px] leading-[22px] border-r border-slate-800/50 overflow-hidden shrink-0"
        >
          {Array.from({ length: lineCount }).map((_, i) => {
            const lineNum = i + 1;
            const isErrorLine = syntaxError && syntaxError.line === lineNum;
            return (
              <div 
                key={i} 
                className={`relative flex items-center justify-end gap-1 font-mono transition-colors ${
                  isErrorLine ? 'text-rose-400 font-bold error-gutter-marker cursor-pointer' : ''
                }`}
                title={isErrorLine ? `${syntaxError.errorType}: ${syntaxError.message}` : undefined}
                onClick={isErrorLine ? handleJumpToError : undefined}
              >
                {isErrorLine && (
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                )}
                <span>{lineNum}</span>
              </div>
            );
          })}
        </div>

        {/* Multi-Layer Editor Canvas */}
        <div className="flex-1 editor-container relative">
          {/* Syntax Highlight Layer with Red Squiggly Underlines */}
          <pre ref={highlightLayerRef} id="highlight-layer" className="editor-layer select-none">
            <code
              ref={highlightContentRef}
              id="highlight-content"
              dangerouslySetInnerHTML={{ 
                __html: highlightPythonCode(
                  code + (code.endsWith('\n') ? ' ' : ''), 
                  syntaxError
                ) 
              }}
            />
          </pre>

          {/* Remote Collaborator Cursors Layer */}
          <div ref={cursorLayerRef} id="cursor-layer" className="editor-layer">
            {(Object.values(collaborators) as UserPresence[]).map((user) => {
              if (user.id === currentUserId || !user.cursor) return null;
              const isStale = Date.now() - (user.cursor.updatedAt || 0) > 20000;
              if (isStale) return null;

              const textBeforeCursor = code.substring(0, user.cursor.pos);
              const lines = textBeforeCursor.split('\n');
              const lineIndex = lines.length - 1;
              const colIndex = lines[lines.length - 1].length;

              const top = lineIndex * lineHeight + 8 - (textareaRef.current?.scrollTop || 0);
              const left = colIndex * charWidth + 12 - (textareaRef.current?.scrollLeft || 0);

              return (
                <div
                  key={user.id}
                  className="remote-cursor"
                  style={{
                    top: `${top}px`,
                    left: `${left}px`,
                    backgroundColor: user.color || '#3b82f6'
                  }}
                >
                  <div
                    className="remote-cursor-label"
                    style={{ backgroundColor: user.color || '#3b82f6' }}
                  >
                    {user.name || user.id}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Editable Transparent Textarea */}
          <textarea
            ref={textareaRef}
            id="code-editor"
            className="editor-layer select-text"
            spellCheck="false"
            autoComplete="off"
            autoCapitalize="off"
            value={code}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            onScroll={handleScroll}
            onClick={() => {
              updateCursorTracking();
              closeAutocomplete();
            }}
            onKeyUp={updateCursorTracking}
            placeholder="# Write Python code here..."
          />

          {/* Autocomplete Popup */}
          {autoBoxPos && autocompleteSuggestions.length > 0 && (
            <AutocompletePopup
              suggestions={autocompleteSuggestions}
              selectedIndex={selectedAutoIndex}
              position={autoBoxPos}
              isMinimized={isAutoMinimized}
              onToggleMinimize={handleToggleMinimize}
              onClose={closeAutocomplete}
              onSelect={applyAutocomplete}
              onHoverIndex={setSelectedAutoIndex}
            />
          )}
        </div>
      </div>

      {/* Editor Status Bar with Live Python Syntax Diagnostics */}
      <div className="bg-slate-900/95 border-t border-slate-800/80 px-2.5 sm:px-3 py-1 text-[10px] text-slate-400 flex justify-between items-center font-mono shrink-0 select-none">
        <div className="flex items-center gap-2 sm:gap-3 overflow-hidden">
          <div className="shrink-0">
            Ln {cursorPos.line}, Col {cursorPos.col}
          </div>

          {/* Syntax Diagnostic Status */}
          {syntaxError ? (
            <button
              onClick={handleJumpToError}
              title="Click to jump to syntax error in editor"
              className="text-rose-400 hover:text-rose-300 font-medium flex items-center gap-1 cursor-pointer transition bg-rose-500/10 hover:bg-rose-500/20 px-1.5 py-0.5 rounded border border-rose-500/30 truncate max-w-[200px] xs:max-w-xs sm:max-w-md"
            >
              <AlertCircle className="w-3 h-3 text-rose-400 shrink-0 animate-pulse" />
              <span className="font-semibold">{syntaxError.errorType}:</span>
              <span className="truncate">{syntaxError.message} (Ln {syntaxError.line}, Col {syntaxError.column})</span>
            </button>
          ) : (
            <span className="text-emerald-400/80 hidden xs:flex items-center gap-1">
              <Check className="w-3 h-3 text-emerald-400 shrink-0" />
              <span>Python syntax valid</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <span>UTF-8</span>
          <span>•</span>
          <span className="text-slate-300 font-medium">Python 3.11</span>
        </div>
      </div>
    </div>
  );
};
