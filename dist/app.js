"use strict";
(() => {
    // ---------------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------------
    const STORAGE_KEY = "log-day-planner:v1";
    const RECENT_ICONS_KEY = "log-day-planner:recent-icons:v1";
    const DEFAULT_START_MIN = 8 * 60; // 08:00
    const DEFAULT_END_MIN = 22 * 60; // 22:00
    const DEFAULT_MAX_DURATION_MIN = 90; // 1:30h
    const MINUTES_PER_DAY = 24 * 60;
    // Scaling formula: height = 22 + 4 * (sqrt(durationMin) - 1)
    const TEXT_HEIGHT_PX = 22;
    const SQRT_SCALE = 4;
    // Minimum height for gaps so the uniform "+ Add task" button always fits
    const MIN_GAP_HEIGHT_PX = 26;
    const DRAG_THRESHOLD_PX = 4;
    const PRECISION_DEADZONE_PX = 8;
    const RECENT_ICON_LIMIT = 8;
    const DIALOG_MORPH_DURATION_MS = 420;
    const DIALOG_MORPH_EASING = "cubic-bezier(0.16, 1, 0.3, 1)";
    const DEFAULT_SUGGESTED_ICONS = [
        "☕", "✦", "💻", "💬", "🍜", "🏃", "📖", "◆",
    ];
    const ICON_CATEGORIES = [
        {
            title: "Work & focus",
            icons: [
                "💻", "✦", "✎", "📝", "📧", "💬", "📞", "🎯",
                "⚙", "🔬", "📊", "🗂", "🔍", "✅", "⏰", "📌",
            ],
        },
        {
            title: "Daily & life",
            icons: [
                "☕", "🍵", "🍳", "🍜", "🥗", "🍎", "🛒", "🧹",
                "🧺", "🚿", "🛏", "🏠", "💊", "🚗", "🚶", "✈",
            ],
        },
        {
            title: "Health & leisure",
            icons: [
                "🏃", "🏋", "🧘", "🚴", "🎵", "🎧", "📖", "🎮",
                "🎬", "🎨", "🌱", "☀", "☾", "★", "♥", "◆",
            ],
        },
        {
            title: "Symbols",
            icons: [
                "●", "○", "◇", "▲", "△", "■", "□", "→",
                "↻", "⚡", "⚑", "♪", "∑", "∞", "·", "—",
            ],
        },
    ];
    const TASK_COLORS = [
        "#3d63dd",
        "#2b8a6e",
        "#c96f32",
        "#7a52c7",
        "#2d7fa3",
        "#b84a62",
        "#6c8c2e",
        "#a06d2e",
    ];
    const START_DOT_COLOR = "#c98a2c";
    const END_DOT_COLOR = "#5b6496";
    // ---------------------------------------------------------------------------
    // Pure Math, Scaling, Precision & Unicode Helpers
    // ---------------------------------------------------------------------------
    function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }
    function durationToHeight(durationMin) {
        if (durationMin <= 1)
            return TEXT_HEIGHT_PX;
        return Math.round(TEXT_HEIGHT_PX + SQRT_SCALE * (Math.sqrt(durationMin) - 1));
    }
    function gapToHeight(gapDurationMin) {
        return Math.max(MIN_GAP_HEIGHT_PX, durationToHeight(gapDurationMin));
    }
    /**
     * Fluid leftward precision scaling:
     *  - dxLeft <= 8px (or moving right): 1.0x (normal 1:1 tracking)
     *  - dxLeft = 20px: ~0.50x
     *  - dxLeft = 35px: ~0.25x (1px per 4px of mouse movement)
     *  - dxLeft = 60px: ~0.12x
     *  - Never exceeds 1.0x, floors at 0.04x so movement never freezes completely.
     */
    function precisionSpeedFactor(dxLeftPx) {
        if (dxLeftPx <= PRECISION_DEADZONE_PX)
            return 1;
        const effective = dxLeftPx - PRECISION_DEADZONE_PX;
        return Math.max(0.04, 1 / (1 + Math.pow(effective / 12, 1.35)));
    }
    function splitGraphemes(text) {
        if (!text)
            return [];
        const intl = Intl;
        if (typeof intl.Segmenter === "function") {
            const segmenter = new intl.Segmenter(undefined, { granularity: "grapheme" });
            return Array.from(segmenter.segment(text), (part) => part.segment);
        }
        return Array.from(text);
    }
    function takeSingleIcon(raw) {
        const trimmed = raw.trim();
        if (!trimmed)
            return "";
        const graphemes = splitGraphemes(trimmed);
        return graphemes.length > 0 ? graphemes[0] : "";
    }
    function formatTime(totalMin) {
        const clamped = clamp(Math.round(totalMin), 0, MINUTES_PER_DAY);
        const hours = Math.floor(clamped / 60);
        const mins = clamped % 60;
        return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
    }
    function parseTime(value) {
        const trimmed = value.trim();
        const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
        if (!match)
            return null;
        const hours = Number(match[1]);
        const mins = Number(match[2]);
        if (hours < 0 || hours > 23 || mins < 0 || mins > 59)
            return null;
        return hours * 60 + mins;
    }
    function formatDurationLabel(durationMin) {
        if (durationMin === 0)
            return "0m";
        const hours = Math.floor(durationMin / 60);
        const mins = durationMin % 60;
        if (hours === 0)
            return `${mins}m`;
        if (mins === 0)
            return `${hours}h`;
        return `${hours}h ${mins}m`;
    }
    function formatDurationInput(durationMin) {
        const hours = Math.floor(durationMin / 60);
        const mins = durationMin % 60;
        return `${hours}:${String(mins).padStart(2, "0")}`;
    }
    function parseDuration(raw) {
        const text = raw.trim().toLowerCase();
        if (!text)
            return null;
        const colonMatch = /^(\d+):([0-5]?\d)$/.exec(text);
        if (colonMatch) {
            return Number(colonMatch[1]) * 60 + Number(colonMatch[2]);
        }
        const hmMatch = /^(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?\s*(?:(\d+)\s*(?:m(?:in(?:ute)?s?)?)?)?$/.exec(text);
        if (hmMatch) {
            const hours = Number(hmMatch[1]);
            const mins = hmMatch[2] ? Number(hmMatch[2]) : 0;
            return Math.round(hours * 60 + mins);
        }
        const minMatch = /^(\d+)\s*(?:m(?:in(?:ute)?s?)?)?$/.exec(text);
        if (minMatch) {
            return Number(minMatch[1]);
        }
        return null;
    }
    function sortTasks(tasks) {
        return [...tasks].sort((a, b) => {
            if (a.startMin !== b.startMin)
                return a.startMin - b.startMin;
            if (a.durationMin !== b.durationMin)
                return a.durationMin - b.durationMin;
            return a.name.localeCompare(b.name);
        });
    }
    function defaultDurationForSlot(startMin, endLimitMin) {
        const available = Math.max(0, endLimitMin - startMin);
        return Math.min(DEFAULT_MAX_DURATION_MIN, available);
    }
    function snapStepForContext(spanMin, speed) {
        if (speed < 0.5 || spanMin < 15)
            return 1;
        return 5;
    }
    function snapTimeInGap(gap, fraction, speed = 1) {
        const f = clamp(fraction, 0, 1);
        const raw = gap.startMin + f * gap.durationMin;
        const step = snapStepForContext(gap.durationMin, speed);
        const snapped = Math.round(raw / step) * step;
        return clamp(snapped, gap.startMin, gap.endMin);
    }
    function findClosestMoveBand(bands, y) {
        if (bands.length === 0)
            return null;
        let best = bands[0];
        let bestDist = distanceToRange(y, best.top, best.bottom);
        for (let i = 1; i < bands.length; i += 1) {
            const dist = distanceToRange(y, bands[i].top, bands[i].bottom);
            if (dist < bestDist) {
                best = bands[i];
                bestDist = dist;
            }
        }
        return best;
    }
    function distanceToRange(y, top, bottom) {
        if (y < top)
            return top - y;
        if (y > bottom)
            return y - bottom;
        return 0;
    }
    function resolveMoveTarget(band, taskDurationMin, y, speed) {
        const bandHeight = Math.max(1, band.bottom - band.top);
        if (band.durationMin < taskDurationMin) {
            return {
                startMin: band.startMin,
                tooSmall: true,
                guideY: band.top,
            };
        }
        const latestStart = band.endMin - taskDurationMin;
        const span = latestStart - band.startMin;
        if (span <= 0) {
            return {
                startMin: band.startMin,
                tooSmall: false,
                guideY: band.top,
            };
        }
        const fraction = clamp((y - band.top) / bandHeight, 0, 1);
        const step = snapStepForContext(span, speed);
        const raw = band.startMin + fraction * span;
        const startMin = clamp(Math.round(raw / step) * step, band.startMin, latestStart);
        const snappedFraction = (startMin - band.startMin) / span;
        return {
            startMin,
            tooSmall: false,
            guideY: Math.round(band.top + snappedFraction * bandHeight),
        };
    }
    function buildMoveBandsFromRows(rows, draggedTask) {
        const bands = [];
        const pushOrMerge = (startMin, endMin, top, bottom) => {
            const prev = bands[bands.length - 1];
            if (prev && prev.endMin === startMin) {
                prev.endMin = endMin;
                prev.durationMin = prev.endMin - prev.startMin;
                prev.bottom = bottom;
            }
            else {
                bands.push({
                    startMin,
                    endMin,
                    durationMin: endMin - startMin,
                    top,
                    bottom,
                });
            }
        };
        for (const row of rows) {
            const { segment, top, bottom } = row;
            if (segment.kind === "gap") {
                pushOrMerge(segment.startMin, segment.endMin, top, bottom);
            }
            else if (segment.kind === "task") {
                const isDragged = segment.task.id === draggedTask.id;
                const canPassThroughZero = draggedTask.durationMin === 0 && segment.task.durationMin === 0;
                if (isDragged || canPassThroughZero) {
                    pushOrMerge(segment.task.startMin, segment.task.startMin + segment.task.durationMin, top, bottom);
                }
            }
        }
        // For 0-duration tasks, allow landing at exact boundaries between touching timed tasks too
        if (draggedTask.durationMin === 0 && bands.length === 0) {
            for (const row of rows) {
                if (row.segment.kind === "task") {
                    const s = row.segment.task.startMin;
                    bands.push({ startMin: s, endMin: s, durationMin: 0, top: row.top, bottom: row.top });
                }
            }
        }
        return bands;
    }
    function generateId() {
        if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
            return crypto.randomUUID();
        }
        return `t-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    }
    function pickNextColorIndex(tasks) {
        const counts = new Array(TASK_COLORS.length).fill(0);
        for (const task of tasks) {
            counts[task.colorIndex % TASK_COLORS.length] += 1;
        }
        let best = 0;
        for (let i = 1; i < counts.length; i += 1) {
            if (counts[i] < counts[best])
                best = i;
        }
        return best;
    }
    // ---------------------------------------------------------------------------
    // State & Storage (Tasks + Recent Icons)
    // ---------------------------------------------------------------------------
    function createEmptyState() {
        return {
            startOfDayMin: DEFAULT_START_MIN,
            endOfDayMin: DEFAULT_END_MIN,
            startLabel: "Start of day",
            startIcon: "☀",
            endLabel: "End of day",
            endIcon: "☾",
            tasks: [],
        };
    }
    function createSampleState() {
        return {
            startOfDayMin: 8 * 60,
            endOfDayMin: 22 * 60,
            startLabel: "Start of day",
            startIcon: "☀",
            endLabel: "End of day",
            endIcon: "☾",
            tasks: [
                { id: generateId(), name: "Coffee & plan", icon: "☕", startMin: 8 * 60, durationMin: 15, colorIndex: 7 },
                { id: generateId(), name: "Standup", icon: "💬", startMin: 8 * 60 + 30, durationMin: 5, colorIndex: 4 },
                { id: generateId(), name: "Deep work", icon: "✦", startMin: 9 * 60, durationMin: 90, colorIndex: 0 },
                { id: generateId(), name: "Quick check-in", icon: "◆", startMin: 10 * 60 + 30, durationMin: 0, colorIndex: 5 },
                { id: generateId(), name: "Code review", icon: "✎", startMin: 10 * 60 + 30, durationMin: 30, colorIndex: 3 },
                { id: generateId(), name: "Lunch", icon: "🍜", startMin: 12 * 60, durationMin: 45, colorIndex: 2 },
                { id: generateId(), name: "Build prototype", icon: "⚙", startMin: 13 * 60, durationMin: 120, colorIndex: 1 },
                { id: generateId(), name: "Gym", icon: "▲", startMin: 17 * 60, durationMin: 60, colorIndex: 6 },
                { id: generateId(), name: "Wind down", icon: "📖", startMin: 20 * 60 + 30, durationMin: 90, colorIndex: 4 },
            ],
        };
    }
    function loadRecentIcons() {
        try {
            const raw = localStorage.getItem(RECENT_ICONS_KEY);
            if (!raw)
                return [];
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed))
                return [];
            const out = [];
            for (const item of parsed) {
                if (typeof item === "string") {
                    const single = takeSingleIcon(item);
                    if (single && !out.includes(single)) {
                        out.push(single);
                        if (out.length >= RECENT_ICON_LIMIT)
                            break;
                    }
                }
            }
            return out;
        }
        catch {
            return [];
        }
    }
    function recordRecentIcon(icon) {
        const single = takeSingleIcon(icon);
        if (!single)
            return;
        recentIcons = [single, ...recentIcons.filter((item) => item !== single)].slice(0, RECENT_ICON_LIMIT);
        try {
            localStorage.setItem(RECENT_ICONS_KEY, JSON.stringify(recentIcons));
        }
        catch {
            // Ignore storage errors
        }
    }
    function buildSuggestedIcons() {
        const row = [...recentIcons];
        for (const preset of DEFAULT_SUGGESTED_ICONS) {
            if (row.length >= RECENT_ICON_LIMIT)
                break;
            if (!row.includes(preset))
                row.push(preset);
        }
        return row.slice(0, RECENT_ICON_LIMIT);
    }
    function loadState() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw)
                return createEmptyState();
            const parsed = JSON.parse(raw);
            if (typeof parsed.startOfDayMin !== "number" ||
                typeof parsed.endOfDayMin !== "number" ||
                !Array.isArray(parsed.tasks)) {
                return createEmptyState();
            }
            const validTasks = [];
            for (const t of parsed.tasks) {
                if (t &&
                    typeof t.id === "string" &&
                    typeof t.name === "string" &&
                    typeof t.startMin === "number" &&
                    typeof t.durationMin === "number") {
                    validTasks.push({
                        id: t.id,
                        name: t.name,
                        icon: typeof t.icon === "string" ? takeSingleIcon(t.icon) : "",
                        startMin: clamp(Math.round(t.startMin), 0, MINUTES_PER_DAY - 1),
                        durationMin: Math.max(0, Math.round(t.durationMin)),
                        colorIndex: typeof t.colorIndex === "number" && Number.isFinite(t.colorIndex)
                            ? Math.abs(Math.floor(t.colorIndex)) % TASK_COLORS.length
                            : 0,
                    });
                }
            }
            return {
                startOfDayMin: clamp(Math.round(parsed.startOfDayMin), 0, MINUTES_PER_DAY - 1),
                endOfDayMin: clamp(Math.round(parsed.endOfDayMin), 1, MINUTES_PER_DAY),
                startLabel: typeof parsed.startLabel === "string" && parsed.startLabel.trim()
                    ? parsed.startLabel
                    : "Start of day",
                startIcon: typeof parsed.startIcon === "string" ? takeSingleIcon(parsed.startIcon) : "☀",
                endLabel: typeof parsed.endLabel === "string" && parsed.endLabel.trim()
                    ? parsed.endLabel
                    : "End of day",
                endIcon: typeof parsed.endIcon === "string" ? takeSingleIcon(parsed.endIcon) : "☾",
                tasks: sortTasks(validTasks),
            };
        }
        catch {
            return createEmptyState();
        }
    }
    function saveState(nextState) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
        }
        catch {
            // Ignore storage errors
        }
    }
    // ---------------------------------------------------------------------------
    // Segment Builder & Validation
    // ---------------------------------------------------------------------------
    function buildSegments(current) {
        const sorted = sortTasks(current.tasks);
        const segments = [
            {
                kind: "start",
                timeMin: current.startOfDayMin,
                label: current.startLabel,
                icon: current.startIcon,
            },
        ];
        let cursor = current.startOfDayMin;
        for (let i = 0; i < sorted.length; i += 1) {
            const task = sorted[i];
            if (task.startMin > cursor) {
                segments.push({
                    kind: "gap",
                    startMin: cursor,
                    endMin: task.startMin,
                    durationMin: task.startMin - cursor,
                });
            }
            const taskEnd = task.startMin + task.durationMin;
            const nextTask = sorted[i + 1];
            const touchingNext = nextTask ? nextTask.startMin === taskEnd : taskEnd === current.endOfDayMin;
            segments.push({
                kind: "task",
                task,
                touchingNext,
            });
            if (taskEnd > cursor) {
                cursor = taskEnd;
            }
        }
        if (current.endOfDayMin > cursor) {
            segments.push({
                kind: "gap",
                startMin: cursor,
                endMin: current.endOfDayMin,
                durationMin: current.endOfDayMin - cursor,
            });
        }
        segments.push({
            kind: "end",
            timeMin: current.endOfDayMin,
            label: current.endLabel,
            icon: current.endIcon,
        });
        return segments;
    }
    function findMaxFitDuration(current, startMin, excludeId) {
        if (startMin < current.startOfDayMin || startMin > current.endOfDayMin) {
            return null;
        }
        let limit = current.endOfDayMin;
        for (const other of current.tasks) {
            if (other.id === excludeId)
                continue;
            const otherEnd = other.startMin + other.durationMin;
            if (other.durationMin > 0 && other.startMin < startMin && startMin < otherEnd) {
                return null;
            }
            if (other.durationMin > 0 && startMin === other.startMin) {
                return 0;
            }
            if (other.startMin >= startMin && other.startMin < limit) {
                if (other.startMin === startMin && other.durationMin === 0) {
                    continue;
                }
                limit = other.startMin;
            }
        }
        return Math.max(0, limit - startMin);
    }
    function validateTaskPlacement(current, startMin, durationMin, excludeId) {
        if (durationMin < 0) {
            return { ok: false, error: "Duration cannot be negative." };
        }
        const endMin = startMin + durationMin;
        if (endMin > MINUTES_PER_DAY) {
            const fitMax = findMaxFitDuration(current, startMin, excludeId);
            return {
                ok: false,
                error: "Task extends past midnight.",
                fitMaxMin: fitMax !== null ? fitMax : undefined,
            };
        }
        if (startMin < current.startOfDayMin) {
            return {
                ok: false,
                error: `Cannot start before ${current.startLabel} (${formatTime(current.startOfDayMin)}).`,
            };
        }
        if (endMin > current.endOfDayMin) {
            const fitMax = findMaxFitDuration(current, startMin, excludeId);
            return {
                ok: false,
                error: `Extends past ${current.endLabel} (${formatTime(current.endOfDayMin)}).`,
                fitMaxMin: fitMax !== null ? fitMax : undefined,
            };
        }
        for (const other of current.tasks) {
            if (other.id === excludeId)
                continue;
            const otherEnd = other.startMin + other.durationMin;
            if (durationMin > 0 && other.durationMin > 0) {
                if (startMin < otherEnd && other.startMin < endMin) {
                    const fitMax = findMaxFitDuration(current, startMin, excludeId);
                    return {
                        ok: false,
                        error: `Overlaps "${other.name}" (${formatTime(other.startMin)}–${formatTime(otherEnd)}).`,
                        fitMaxMin: fitMax !== null && fitMax > 0 ? fitMax : undefined,
                    };
                }
            }
            else if (durationMin === 0 && other.durationMin > 0) {
                if (other.startMin < startMin && startMin < otherEnd) {
                    return {
                        ok: false,
                        error: `Falls inside "${other.name}" (${formatTime(other.startMin)}–${formatTime(otherEnd)}).`,
                    };
                }
            }
            else if (durationMin > 0 && other.durationMin === 0) {
                if (startMin < other.startMin && other.startMin < endMin) {
                    const fitMax = findMaxFitDuration(current, startMin, excludeId);
                    return {
                        ok: false,
                        error: `Overlaps "${other.name}" (${formatTime(other.startMin)}).`,
                        fitMaxMin: fitMax !== null ? fitMax : undefined,
                    };
                }
            }
        }
        return { ok: true };
    }
    function validateBoundaryStart(current, newStartMin) {
        if (newStartMin >= current.endOfDayMin) {
            return {
                ok: false,
                error: `Must be earlier than ${current.endLabel} (${formatTime(current.endOfDayMin)}).`,
            };
        }
        const sorted = sortTasks(current.tasks);
        if (sorted.length > 0 && newStartMin > sorted[0].startMin) {
            return {
                ok: false,
                error: `Must be at or before "${sorted[0].name}" (${formatTime(sorted[0].startMin)}).`,
            };
        }
        return { ok: true };
    }
    function validateBoundaryEnd(current, newEndMin) {
        if (newEndMin <= current.startOfDayMin) {
            return {
                ok: false,
                error: `Must be later than ${current.startLabel} (${formatTime(current.startOfDayMin)}).`,
            };
        }
        let latestEnd = current.startOfDayMin;
        let latestTask = null;
        for (const task of current.tasks) {
            const end = task.startMin + task.durationMin;
            if (!latestTask || end > latestEnd) {
                latestEnd = end;
                latestTask = task;
            }
        }
        if (latestTask && newEndMin < latestEnd) {
            return {
                ok: false,
                error: `Must be at or after "${latestTask.name}" ends (${formatTime(latestEnd)}).`,
            };
        }
        return { ok: true };
    }
    // ---------------------------------------------------------------------------
    // DOM References
    // ---------------------------------------------------------------------------
    function requireEl(id) {
        const el = document.getElementById(id);
        if (!el)
            throw new Error(`Missing required element #${id}`);
        return el;
    }
    const dayTitleEl = requireEl("day-title");
    const dayStatsEl = requireEl("day-stats");
    const btnSampleEl = requireEl("btn-sample");
    const btnClearEl = requireEl("btn-clear");
    const timelineEl = requireEl("timeline");
    const dialogEl = requireEl("task-dialog");
    const formEl = requireEl("task-form");
    const dialogTitleEl = requireEl("dialog-title");
    const btnDialogCloseEl = requireEl("btn-dialog-close");
    const fieldNameEl = requireEl("field-name");
    const btnToggleIconsEl = requireEl("btn-toggle-icons");
    const iconRecentRowEl = requireEl("icon-recent-row");
    const iconGridPanelEl = requireEl("icon-grid-panel");
    const fieldIconEl = requireEl("field-icon");
    const fieldStartEl = requireEl("field-start");
    const fieldDurationEl = requireEl("field-duration");
    const durationHintEl = requireEl("duration-hint");
    const dialogErrorEl = requireEl("dialog-error");
    const dialogErrorTextEl = requireEl("dialog-error-text");
    const btnFitMaxEl = requireEl("btn-fit-max");
    const btnDeleteEl = requireEl("btn-delete");
    const btnCancelEl = requireEl("btn-cancel");
    const btnSaveEl = requireEl("btn-save");
    const fitDialogEl = requireEl("fit-dialog");
    const fitDialogTextEl = requireEl("fit-dialog-text");
    const btnFitUndoEl = requireEl("btn-fit-undo");
    const btnFitResizeEl = requireEl("btn-fit-resize");
    // ---------------------------------------------------------------------------
    // Runtime State
    // ---------------------------------------------------------------------------
    let state = loadState();
    let recentIcons = loadRecentIcons();
    let dialogMode = null;
    let activeFitMaxMin = null;
    let pendingFitMove = null;
    let gapDrag = null;
    let taskDrag = null;
    let isComposingIcon = false;
    let dialogMorphAnimations = [];
    let dialogMorphLabelEl = null;
    let dialogMorphSourceEl = null;
    let renderedRows = [];
    // ---------------------------------------------------------------------------
    // Badge Helper
    // ---------------------------------------------------------------------------
    function setBadgeContent(badgeEl, text, speed) {
        badgeEl.textContent = text;
        if (speed < 0.99) {
            const pill = document.createElement("span");
            pill.className = "drag-speed-pill";
            pill.textContent = `${speed.toFixed(2)}×`;
            badgeEl.appendChild(pill);
        }
    }
    // ---------------------------------------------------------------------------
    // Rendering
    // ---------------------------------------------------------------------------
    function renderHeader() {
        const now = new Date();
        const formatter = new Intl.DateTimeFormat(undefined, {
            weekday: "long",
            month: "short",
            day: "numeric",
        });
        dayTitleEl.textContent = formatter.format(now);
        const totalDayMin = Math.max(0, state.endOfDayMin - state.startOfDayMin);
        const scheduledMin = state.tasks.reduce((sum, task) => sum + task.durationMin, 0);
        const freeMin = Math.max(0, totalDayMin - scheduledMin);
        const count = state.tasks.length;
        const taskWord = count === 1 ? "task" : "tasks";
        if (count === 0) {
            dayStatsEl.textContent = `${formatTime(state.startOfDayMin)}–${formatTime(state.endOfDayMin)} · ${formatDurationLabel(totalDayMin)} open`;
        }
        else {
            dayStatsEl.textContent = `${count} ${taskWord} · ${formatDurationLabel(scheduledMin)} scheduled · ${formatDurationLabel(freeMin)} free`;
        }
        btnSampleEl.hidden = count > 0;
        btnClearEl.hidden = count === 0;
    }
    function renderBoundaryRow(segment) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "timeline-row task-row is-zero is-boundary";
        row.style.height = `${TEXT_HEIGHT_PX}px`;
        const color = segment.kind === "start" ? START_DOT_COLOR : END_DOT_COLOR;
        row.style.setProperty("--task-color", color);
        row.setAttribute("aria-label", `${segment.label} at ${formatTime(segment.timeMin)}. Click to customize.`);
        const timeEl = document.createElement("span");
        timeEl.className = "row-time is-zero is-boundary";
        timeEl.textContent = formatTime(segment.timeMin);
        const laneEl = document.createElement("span");
        laneEl.className = "row-lane";
        const dotEl = document.createElement("span");
        dotEl.className = "task-dot is-boundary";
        laneEl.appendChild(dotEl);
        const contentEl = document.createElement("span");
        contentEl.className = "task-content";
        if (segment.icon) {
            const iconEl = document.createElement("span");
            iconEl.className = "task-icon";
            iconEl.textContent = segment.icon;
            contentEl.appendChild(iconEl);
        }
        const nameEl = document.createElement("span");
        nameEl.className = "task-name";
        nameEl.textContent = segment.label;
        contentEl.appendChild(nameEl);
        const metaEl = document.createElement("span");
        metaEl.className = "task-meta";
        metaEl.textContent = "Edit time";
        contentEl.appendChild(metaEl);
        row.append(timeEl, laneEl, contentEl);
        row.addEventListener("click", () => {
            openDialog(segment.kind === "start" ? { kind: "edit-start" } : { kind: "edit-end" });
        });
        return row;
    }
    function renderTaskRow(segment) {
        const { task, touchingNext } = segment;
        const isZero = task.durationMin === 0;
        const height = durationToHeight(task.durationMin);
        const color = TASK_COLORS[task.colorIndex % TASK_COLORS.length];
        const row = document.createElement("button");
        row.type = "button";
        row.className = "timeline-row task-row";
        if (isZero)
            row.classList.add("is-zero");
        if (touchingNext && !isZero)
            row.classList.add("is-touching-next");
        row.style.height = `${height}px`;
        row.style.setProperty("--task-color", color);
        row.title = "Click to edit, or drag to move (slide left for precision)";
        const endMin = task.startMin + task.durationMin;
        const timeLabel = isZero
            ? formatTime(task.startMin)
            : `${formatTime(task.startMin)}–${formatTime(endMin)}`;
        row.setAttribute("aria-label", `${task.name}, ${timeLabel} (${formatDurationLabel(task.durationMin)}). Click to edit or drag to move.`);
        const timeEl = document.createElement("span");
        timeEl.className = isZero ? "row-time is-zero" : "row-time";
        const startSpan = document.createElement("span");
        startSpan.textContent = formatTime(task.startMin);
        timeEl.appendChild(startSpan);
        if (!isZero && height >= 40) {
            const endSpan = document.createElement("span");
            endSpan.className = "row-time-end";
            endSpan.textContent = formatTime(endMin);
            timeEl.appendChild(endSpan);
        }
        const laneEl = document.createElement("span");
        laneEl.className = "row-lane";
        const markerEl = document.createElement("span");
        markerEl.className = isZero ? "task-dot" : "task-bar";
        laneEl.appendChild(markerEl);
        const contentEl = document.createElement("span");
        contentEl.className = "task-content";
        if (task.icon) {
            const iconEl = document.createElement("span");
            iconEl.className = "task-icon";
            iconEl.textContent = task.icon;
            contentEl.appendChild(iconEl);
        }
        const nameEl = document.createElement("span");
        nameEl.className = "task-name";
        nameEl.textContent = task.name;
        contentEl.appendChild(nameEl);
        const metaEl = document.createElement("span");
        metaEl.className = "task-meta";
        metaEl.textContent = isZero ? "0m" : formatDurationLabel(task.durationMin);
        contentEl.appendChild(metaEl);
        row.append(timeEl, laneEl, contentEl);
        row.addEventListener("pointerdown", (event) => {
            if (event.button !== 0 && event.pointerType === "mouse")
                return;
            event.preventDefault();
            startTaskDrag(event, task, row);
        });
        row.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openDialog({ kind: "edit-task", taskId: task.id });
            }
        });
        return row;
    }
    function renderGapRow(gap) {
        const height = gapToHeight(gap.durationMin);
        const row = document.createElement("div");
        row.className = "timeline-row gap-row";
        row.style.height = `${height}px`;
        row.title = `Click to add at ${formatTime(gap.startMin)}, or drag up/down to choose a time (slide left for precision)`;
        const timeEl = document.createElement("div");
        timeEl.className = "row-time";
        const topBound = document.createElement("span");
        topBound.className = "gap-bound-time top";
        topBound.textContent = formatTime(gap.startMin);
        const bottomBound = document.createElement("span");
        bottomBound.className = "gap-bound-time bottom";
        bottomBound.textContent = formatTime(gap.endMin);
        timeEl.append(topBound, bottomBound);
        const laneEl = document.createElement("div");
        laneEl.className = "row-lane";
        const lineEl = document.createElement("span");
        lineEl.className = "gap-line";
        laneEl.appendChild(lineEl);
        const contentEl = document.createElement("div");
        contentEl.className = "gap-content";
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "gap-add-btn";
        addBtn.textContent = "+ Add task";
        addBtn.setAttribute("aria-label", `Add task in gap from ${formatTime(gap.startMin)} to ${formatTime(gap.endMin)}`);
        const durationEl = document.createElement("span");
        durationEl.className = "gap-duration";
        durationEl.textContent = `${formatDurationLabel(gap.durationMin)} free`;
        contentEl.append(addBtn, durationEl);
        row.append(timeEl, laneEl, contentEl);
        row.addEventListener("pointerdown", (event) => {
            if (event.button !== 0 && event.pointerType === "mouse")
                return;
            event.preventDefault();
            startGapDrag(event, gap, row, addBtn);
        });
        addBtn.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openDialog({
                    kind: "create",
                    defaultStartMin: gap.startMin,
                    defaultDurationMin: defaultDurationForSlot(gap.startMin, gap.endMin),
                }, addBtn);
            }
        });
        return row;
    }
    function renderTimeline() {
        renderHeader();
        const segments = buildSegments(state);
        const fragment = document.createDocumentFragment();
        renderedRows = [];
        for (const segment of segments) {
            let el;
            switch (segment.kind) {
                case "start":
                case "end":
                    el = renderBoundaryRow(segment);
                    break;
                case "task":
                    el = renderTaskRow(segment);
                    break;
                case "gap":
                    el = renderGapRow(segment);
                    break;
            }
            renderedRows.push({ segment, el });
            fragment.appendChild(el);
        }
        timelineEl.replaceChildren(fragment);
    }
    // ---------------------------------------------------------------------------
    // Gap Drag-to-Add (with fluid leftward precision scaling)
    // ---------------------------------------------------------------------------
    function startGapDrag(event, gap, gapEl, btnEl) {
        cleanupAllDrags();
        const rect = gapEl.getBoundingClientRect();
        const guideEl = document.createElement("div");
        guideEl.className = "drag-guide in-gap";
        guideEl.hidden = true;
        const dotEl = document.createElement("span");
        dotEl.className = "drag-guide-dot";
        const badgeEl = document.createElement("span");
        badgeEl.className = "drag-guide-badge";
        guideEl.append(dotEl, badgeEl);
        gapEl.appendChild(guideEl);
        gapEl.setPointerCapture(event.pointerId);
        gapDrag = {
            pointerId: event.pointerId,
            gap,
            gapEl,
            btnEl,
            guideEl,
            badgeEl,
            startClientX: event.clientX,
            startClientY: event.clientY,
            lastClientY: event.clientY,
            gapHeight: Math.max(1, rect.height),
            effectiveY: clamp(event.clientY - rect.top, 0, Math.max(1, rect.height)),
            speed: 1,
            active: false,
            snappedMin: gap.startMin,
        };
        gapEl.addEventListener("pointermove", onGapPointerMove);
        gapEl.addEventListener("pointerup", onGapPointerUp);
        gapEl.addEventListener("pointercancel", onGapPointerCancel);
        window.addEventListener("keydown", onDragKeyDown);
    }
    function updateGapDragVisual(session) {
        const fraction = clamp(session.effectiveY / session.gapHeight, 0, 1);
        const snappedMin = snapTimeInGap(session.gap, fraction, session.speed);
        session.snappedMin = snappedMin;
        const snappedFraction = session.gap.durationMin > 0
            ? (snappedMin - session.gap.startMin) / session.gap.durationMin
            : 0;
        const topPx = clamp(Math.round(snappedFraction * session.gapHeight), 0, session.gapHeight);
        session.guideEl.style.top = `${topPx}px`;
        const maxFit = defaultDurationForSlot(snappedMin, session.gap.endMin);
        const slotText = maxFit === 0 ? "0m dot" : `up to ${formatDurationLabel(maxFit)}`;
        setBadgeContent(session.badgeEl, `${formatTime(snappedMin)} · ${slotText}`, session.speed);
    }
    function onGapPointerMove(event) {
        if (!gapDrag || event.pointerId !== gapDrag.pointerId)
            return;
        const deltaX = Math.abs(event.clientX - gapDrag.startClientX);
        const deltaY = Math.abs(event.clientY - gapDrag.startClientY);
        const dxLeft = Math.max(0, gapDrag.startClientX - event.clientX);
        gapDrag.speed = precisionSpeedFactor(dxLeft);
        if (!gapDrag.active && (deltaY >= DRAG_THRESHOLD_PX || deltaX >= DRAG_THRESHOLD_PX)) {
            gapDrag.active = true;
            gapDrag.guideEl.hidden = false;
            gapDrag.gapEl.classList.add("is-drag-active");
            gapDrag.btnEl.classList.add("is-dragging");
            timelineEl.classList.add("is-dragging");
        }
        const dy = event.clientY - gapDrag.lastClientY;
        gapDrag.lastClientY = event.clientY;
        gapDrag.effectiveY = clamp(gapDrag.effectiveY + dy * gapDrag.speed, 0, gapDrag.gapHeight);
        if (gapDrag.active) {
            updateGapDragVisual(gapDrag);
        }
    }
    function onGapPointerUp(event) {
        if (!gapDrag || event.pointerId !== gapDrag.pointerId)
            return;
        const session = gapDrag;
        const wasDragged = session.active;
        const startMin = wasDragged ? session.snappedMin : session.gap.startMin;
        const defaultDurationMin = defaultDurationForSlot(startMin, session.gap.endMin);
        cleanupGapDrag();
        openDialog({
            kind: "create",
            defaultStartMin: startMin,
            defaultDurationMin,
        }, session.btnEl);
    }
    function onGapPointerCancel(event) {
        if (!gapDrag || event.pointerId !== gapDrag.pointerId)
            return;
        cleanupGapDrag();
    }
    function cleanupGapDrag() {
        if (!gapDrag)
            return;
        const session = gapDrag;
        gapDrag = null;
        try {
            if (session.gapEl.hasPointerCapture(session.pointerId)) {
                session.gapEl.releasePointerCapture(session.pointerId);
            }
        }
        catch {
            // Already released
        }
        session.gapEl.removeEventListener("pointermove", onGapPointerMove);
        session.gapEl.removeEventListener("pointerup", onGapPointerUp);
        session.gapEl.removeEventListener("pointercancel", onGapPointerCancel);
        if (!taskDrag)
            window.removeEventListener("keydown", onDragKeyDown);
        session.guideEl.remove();
        session.gapEl.classList.remove("is-drag-active");
        session.btnEl.classList.remove("is-dragging");
        timelineEl.classList.remove("is-dragging");
    }
    // ---------------------------------------------------------------------------
    // Task Drag-to-Move (layout frozen until drop; snaps to closest gap)
    // ---------------------------------------------------------------------------
    function startTaskDrag(event, task, sourceEl) {
        cleanupAllDrags();
        const timelineRect = timelineEl.getBoundingClientRect();
        const rowRects = renderedRows.map(({ segment, el }) => {
            const rect = el.getBoundingClientRect();
            return {
                segment,
                top: rect.top - timelineRect.top,
                bottom: rect.bottom - timelineRect.top,
            };
        });
        const bands = buildMoveBandsFromRows(rowRects, task);
        const minY = rowRects.length > 0 ? rowRects[0].top : 0;
        const maxY = rowRects.length > 0 ? rowRects[rowRects.length - 1].bottom : timelineRect.height;
        const taskColor = TASK_COLORS[task.colorIndex % TASK_COLORS.length];
        const bandHighlightEl = document.createElement("div");
        bandHighlightEl.className = "move-band-highlight";
        bandHighlightEl.hidden = true;
        const guideEl = document.createElement("div");
        guideEl.className = "drag-guide";
        guideEl.style.setProperty("--guide-color", taskColor);
        guideEl.hidden = true;
        const dotEl = document.createElement("span");
        dotEl.className = "drag-guide-dot";
        const badgeEl = document.createElement("span");
        badgeEl.className = "drag-guide-badge";
        guideEl.append(dotEl, badgeEl);
        timelineEl.append(bandHighlightEl, guideEl);
        sourceEl.setPointerCapture(event.pointerId);
        taskDrag = {
            pointerId: event.pointerId,
            task,
            sourceEl,
            bandHighlightEl,
            guideEl,
            badgeEl,
            bands,
            minY,
            maxY,
            startClientX: event.clientX,
            startClientY: event.clientY,
            lastClientY: event.clientY,
            effectiveY: clamp(event.clientY - timelineRect.top, minY, maxY),
            speed: 1,
            active: false,
            targetBand: null,
            targetStartMin: task.startMin,
            tooSmall: false,
        };
        sourceEl.addEventListener("pointermove", onTaskPointerMove);
        sourceEl.addEventListener("pointerup", onTaskPointerUp);
        sourceEl.addEventListener("pointercancel", onTaskPointerCancel);
        window.addEventListener("keydown", onDragKeyDown);
    }
    function updateTaskDragVisual(session) {
        const band = findClosestMoveBand(session.bands, session.effectiveY);
        if (!band)
            return;
        const resolved = resolveMoveTarget(band, session.task.durationMin, session.effectiveY, session.speed);
        session.targetBand = band;
        session.targetStartMin = resolved.startMin;
        session.tooSmall = resolved.tooSmall;
        session.bandHighlightEl.style.top = `${band.top}px`;
        session.bandHighlightEl.style.height = `${Math.max(4, band.bottom - band.top)}px`;
        session.bandHighlightEl.classList.toggle("is-too-small", resolved.tooSmall);
        session.guideEl.style.top = `${resolved.guideY}px`;
        session.guideEl.classList.toggle("is-too-small", resolved.tooSmall);
        const prefix = session.task.icon ? `${session.task.icon} ` : "";
        let text = "";
        if (resolved.tooSmall) {
            text = `${prefix}${session.task.name} · ${formatTime(band.startMin)} (fits ${formatDurationLabel(band.durationMin)})`;
        }
        else if (session.task.durationMin === 0) {
            text = `${prefix}${session.task.name} · ${formatTime(resolved.startMin)}`;
        }
        else {
            const endMin = resolved.startMin + session.task.durationMin;
            text = `${prefix}${session.task.name} · ${formatTime(resolved.startMin)}–${formatTime(endMin)}`;
        }
        setBadgeContent(session.badgeEl, text, session.speed);
    }
    function onTaskPointerMove(event) {
        if (!taskDrag || event.pointerId !== taskDrag.pointerId)
            return;
        const deltaX = Math.abs(event.clientX - taskDrag.startClientX);
        const deltaY = Math.abs(event.clientY - taskDrag.startClientY);
        const dxLeft = Math.max(0, taskDrag.startClientX - event.clientX);
        taskDrag.speed = precisionSpeedFactor(dxLeft);
        if (!taskDrag.active && (deltaY >= DRAG_THRESHOLD_PX || deltaX >= DRAG_THRESHOLD_PX)) {
            taskDrag.active = true;
            taskDrag.sourceEl.classList.add("is-dragging-source");
            taskDrag.bandHighlightEl.hidden = false;
            taskDrag.guideEl.hidden = false;
            timelineEl.classList.add("is-dragging");
        }
        const dy = event.clientY - taskDrag.lastClientY;
        taskDrag.lastClientY = event.clientY;
        taskDrag.effectiveY = clamp(taskDrag.effectiveY + dy * taskDrag.speed, taskDrag.minY, taskDrag.maxY);
        if (taskDrag.active) {
            updateTaskDragVisual(taskDrag);
        }
    }
    function onTaskPointerUp(event) {
        if (!taskDrag || event.pointerId !== taskDrag.pointerId)
            return;
        const session = taskDrag;
        const wasDragged = session.active;
        const task = session.task;
        const band = session.targetBand;
        const targetStartMin = session.targetStartMin;
        const tooSmall = session.tooSmall;
        cleanupTaskDrag();
        if (!wasDragged) {
            openDialog({ kind: "edit-task", taskId: task.id });
            return;
        }
        if (!band)
            return;
        if (tooSmall) {
            openFitDialog({
                taskId: task.id,
                taskName: task.name,
                oldDurationMin: task.durationMin,
                newStartMin: band.startMin,
                newDurationMin: band.durationMin,
            });
            return;
        }
        if (targetStartMin !== task.startMin) {
            state = {
                ...state,
                tasks: sortTasks(state.tasks.map((item) => item.id === task.id ? { ...item, startMin: targetStartMin } : item)),
            };
            saveState(state);
            renderTimeline();
        }
    }
    function onTaskPointerCancel(event) {
        if (!taskDrag || event.pointerId !== taskDrag.pointerId)
            return;
        cleanupTaskDrag();
    }
    function cleanupTaskDrag() {
        if (!taskDrag)
            return;
        const session = taskDrag;
        taskDrag = null;
        try {
            if (session.sourceEl.hasPointerCapture(session.pointerId)) {
                session.sourceEl.releasePointerCapture(session.pointerId);
            }
        }
        catch {
            // Already released
        }
        session.sourceEl.removeEventListener("pointermove", onTaskPointerMove);
        session.sourceEl.removeEventListener("pointerup", onTaskPointerUp);
        session.sourceEl.removeEventListener("pointercancel", onTaskPointerCancel);
        if (!gapDrag)
            window.removeEventListener("keydown", onDragKeyDown);
        session.sourceEl.classList.remove("is-dragging-source");
        session.bandHighlightEl.remove();
        session.guideEl.remove();
        timelineEl.classList.remove("is-dragging");
    }
    function onDragKeyDown(event) {
        if (event.key === "Escape" && (gapDrag || taskDrag)) {
            event.preventDefault();
            cleanupAllDrags();
        }
    }
    function cleanupAllDrags() {
        cleanupGapDrag();
        cleanupTaskDrag();
    }
    // ---------------------------------------------------------------------------
    // Too-Small Gap Dialog (Resize to fit / Undo)
    // ---------------------------------------------------------------------------
    function openFitDialog(pending) {
        pendingFitMove = pending;
        const endMin = pending.newStartMin + pending.newDurationMin;
        const fitLabel = formatDurationLabel(pending.newDurationMin);
        const oldLabel = formatDurationLabel(pending.oldDurationMin);
        fitDialogTextEl.textContent = "";
        const lead = document.createTextNode("Moving ");
        const nameStrong = document.createElement("strong");
        nameStrong.textContent = pending.taskName;
        const mid = document.createTextNode(` (${oldLabel}) into ${formatTime(pending.newStartMin)}–${formatTime(endMin)} (${fitLabel} available). Resize it to fit or undo?`);
        fitDialogTextEl.append(lead, nameStrong, mid);
        btnFitResizeEl.textContent = `Resize to ${fitLabel}`;
        if (!fitDialogEl.open) {
            fitDialogEl.showModal();
        }
        btnFitResizeEl.focus();
    }
    function closeFitDialog() {
        pendingFitMove = null;
        if (fitDialogEl.open) {
            fitDialogEl.close();
        }
    }
    // ---------------------------------------------------------------------------
    // Curated Icon Picker (Recents row + expandable full grid + custom input)
    // ---------------------------------------------------------------------------
    function createIconTile(icon, selectedIcon) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "icon-tile";
        if (icon === selectedIcon)
            btn.classList.add("is-selected");
        btn.textContent = icon;
        btn.setAttribute("aria-label", `Use icon ${icon}`);
        btn.setAttribute("aria-pressed", String(icon === selectedIcon));
        btn.addEventListener("click", () => {
            fieldIconEl.value = icon;
            updateIconSelectionUI();
        });
        return btn;
    }
    function renderIconPicker() {
        const selected = takeSingleIcon(fieldIconEl.value);
        const recentFrag = document.createDocumentFragment();
        for (const icon of buildSuggestedIcons()) {
            recentFrag.appendChild(createIconTile(icon, selected));
        }
        iconRecentRowEl.replaceChildren(recentFrag);
        const gridFrag = document.createDocumentFragment();
        for (const category of ICON_CATEGORIES) {
            const section = document.createElement("div");
            section.className = "icon-category";
            const title = document.createElement("div");
            title.className = "icon-category-title";
            title.textContent = category.title;
            const grid = document.createElement("div");
            grid.className = "icon-category-grid";
            for (const icon of category.icons) {
                grid.appendChild(createIconTile(icon, selected));
            }
            section.append(title, grid);
            gridFrag.appendChild(section);
        }
        iconGridPanelEl.replaceChildren(gridFrag);
    }
    function updateIconSelectionUI() {
        const single = takeSingleIcon(fieldIconEl.value);
        const tiles = dialogEl.querySelectorAll(".icon-tile");
        tiles.forEach((tile) => {
            const isSelected = Boolean(single) && tile.textContent === single;
            tile.classList.toggle("is-selected", isSelected);
            tile.setAttribute("aria-pressed", String(isSelected));
        });
    }
    function setIconGridExpanded(expanded) {
        iconGridPanelEl.hidden = !expanded;
        btnToggleIconsEl.setAttribute("aria-expanded", String(expanded));
        btnToggleIconsEl.textContent = expanded ? "Hide icons ▴" : "More icons ▾";
    }
    function clampIconInput() {
        if (isComposingIcon)
            return;
        const single = takeSingleIcon(fieldIconEl.value);
        if (fieldIconEl.value !== single) {
            fieldIconEl.value = single;
        }
        updateIconSelectionUI();
    }
    // ---------------------------------------------------------------------------
    // Add / Edit Dialog
    // ---------------------------------------------------------------------------
    function clearDialogError() {
        activeFitMaxMin = null;
        dialogErrorEl.hidden = true;
        dialogErrorTextEl.textContent = "";
        btnFitMaxEl.hidden = true;
        btnFitMaxEl.textContent = "";
    }
    function showDialogError(message, fitMaxMin) {
        dialogErrorTextEl.textContent = message;
        dialogErrorEl.hidden = false;
        if (typeof fitMaxMin === "number" && fitMaxMin >= 0) {
            activeFitMaxMin = fitMaxMin;
            btnFitMaxEl.hidden = false;
            btnFitMaxEl.textContent = `Fit ${formatDurationLabel(fitMaxMin)}`;
        }
        else {
            activeFitMaxMin = null;
            btnFitMaxEl.hidden = true;
            btnFitMaxEl.textContent = "";
        }
    }
    function updateDurationHint() {
        if (!dialogMode) {
            durationHintEl.textContent = "";
            return;
        }
        if (dialogMode.kind === "edit-start" || dialogMode.kind === "edit-end") {
            durationHintEl.textContent = "0-duration boundary marker";
            return;
        }
        const parsedDuration = parseDuration(fieldDurationEl.value);
        if (parsedDuration === null) {
            durationHintEl.textContent = "Use H:MM (e.g. 1:30) or minutes (e.g. 45m)";
            return;
        }
        if (parsedDuration === 0) {
            durationHintEl.textContent = "0 min · displayed as a dot";
            return;
        }
        const parsedStart = parseTime(fieldStartEl.value);
        if (parsedStart !== null) {
            const endMin = parsedStart + parsedDuration;
            if (endMin <= MINUTES_PER_DAY) {
                durationHintEl.textContent = `${parsedDuration} min · ends ${formatTime(endMin)}`;
            }
            else {
                durationHintEl.textContent = `${parsedDuration} min · past midnight`;
            }
        }
        else {
            durationHintEl.textContent = `${parsedDuration} min`;
        }
    }
    function finishDialogMorph(preserveFinalPosition = false) {
        if (preserveFinalPosition) {
            const rect = dialogEl.getBoundingClientRect();
            dialogEl.style.position = "fixed";
            dialogEl.style.margin = "0";
            dialogEl.style.left = `${rect.left}px`;
            dialogEl.style.top = `${rect.top}px`;
            dialogEl.style.width = `${rect.width}px`;
            dialogEl.style.height = `${rect.height}px`;
            dialogEl.style.maxWidth = "none";
            dialogEl.style.maxHeight = "none";
        }
        for (const animation of dialogMorphAnimations) {
            animation.cancel();
        }
        dialogMorphAnimations = [];
        dialogMorphLabelEl?.remove();
        dialogMorphLabelEl = null;
        dialogEl.classList.remove("is-morphing");
        if (!preserveFinalPosition) {
            dialogMorphSourceEl?.classList.remove("is-dialog-open-source");
            dialogMorphSourceEl = null;
            for (const property of ["position", "left", "top", "width", "height"]) {
                formEl.style.removeProperty(property);
            }
            for (const property of [
                "position",
                "margin",
                "left",
                "top",
                "width",
                "height",
                "max-width",
                "max-height",
            ]) {
                dialogEl.style.removeProperty(property);
            }
        }
    }
    function focusDialogForMode(mode) {
        if (mode.kind === "edit-start" || mode.kind === "edit-end") {
            fieldStartEl.focus();
        }
        else {
            fieldNameEl.focus();
            if (mode.kind === "edit-task") {
                fieldNameEl.select();
            }
        }
    }
    function animateDialogFromButton(trigger, mode) {
        const start = trigger.getBoundingClientRect();
        finishDialogMorph();
        dialogMorphSourceEl = trigger;
        trigger.classList.add("is-dialog-open-source");
        if (start.width <= 0 ||
            start.height <= 0 ||
            window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            focusDialogForMode(mode);
            return;
        }
        const triggerStyle = getComputedStyle(trigger);
        const end = dialogEl.getBoundingClientRect();
        const endForm = formEl.getBoundingClientRect();
        const dialogStyle = getComputedStyle(dialogEl);
        const label = document.createElement("div");
        label.className = "dialog-morph-label";
        label.setAttribute("aria-hidden", "true");
        label.textContent = trigger.textContent?.trim() || "Add task";
        label.style.color = triggerStyle.color;
        label.style.fontFamily = triggerStyle.fontFamily;
        label.style.fontSize = triggerStyle.fontSize;
        label.style.fontWeight = triggerStyle.fontWeight;
        label.style.letterSpacing = triggerStyle.letterSpacing;
        dialogMorphLabelEl = label;
        dialogEl.prepend(label);
        dialogEl.classList.add("is-morphing");
        const startBackground = triggerStyle.backgroundColor;
        const endBackground = dialogStyle.backgroundColor;
        const startShadow = triggerStyle.boxShadow;
        const endShadow = dialogStyle.boxShadow;
        const startBorder = triggerStyle.borderColor;
        const endBorder = dialogStyle.borderColor;
        dialogEl.style.position = "fixed";
        dialogEl.style.margin = "0";
        dialogEl.style.left = `${start.left}px`;
        dialogEl.style.top = `${start.top}px`;
        dialogEl.style.width = `${start.width}px`;
        dialogEl.style.height = `${start.height}px`;
        dialogEl.style.maxWidth = "none";
        dialogEl.style.maxHeight = "none";
        formEl.style.position = "fixed";
        formEl.style.left = `${endForm.left}px`;
        formEl.style.top = `${endForm.top}px`;
        formEl.style.width = `${endForm.width}px`;
        formEl.style.height = `${endForm.height}px`;
        const shapeAnimation = dialogEl.animate([
            {
                left: `${start.left}px`,
                top: `${start.top}px`,
                width: `${start.width}px`,
                height: `${start.height}px`,
                borderRadius: triggerStyle.borderRadius,
                backgroundColor: startBackground,
                borderColor: startBorder,
                boxShadow: startShadow,
            },
            {
                left: `${end.left}px`,
                top: `${end.top}px`,
                width: `${end.width}px`,
                height: `${end.height}px`,
                borderRadius: dialogStyle.borderRadius,
                backgroundColor: endBackground,
                borderColor: endBorder,
                boxShadow: endShadow,
            },
        ], {
            duration: DIALOG_MORPH_DURATION_MS,
            easing: DIALOG_MORPH_EASING,
            fill: "both",
        });
        const labelAnimation = label.animate([
            { opacity: 1, transform: "scale(1)", offset: 0 },
            { opacity: 1, transform: "scale(1.05)", offset: 0.1 },
            { opacity: 0, transform: "scale(1.03)", offset: 0.21 },
            { opacity: 0, transform: "scale(1.03)", offset: 1 },
        ], {
            duration: DIALOG_MORPH_DURATION_MS,
            easing: "linear",
            fill: "both",
        });
        const formAnimation = formEl.animate([
            { opacity: 0, offset: 0 },
            { opacity: 0, offset: 0.14 },
            { opacity: 1, offset: 0.25 },
            { opacity: 1, offset: 1 },
        ], {
            duration: DIALOG_MORPH_DURATION_MS,
            easing: "linear",
            fill: "both",
        });
        const formPositionAnimation = formEl.animate([
            {
                transform: `translate(${start.left - endForm.left}px, ${start.top - endForm.top}px) scale(0.98)`,
            },
            { transform: "translate(0px, 0px) scale(1)" },
        ], {
            duration: DIALOG_MORPH_DURATION_MS,
            easing: DIALOG_MORPH_EASING,
            fill: "both",
        });
        const formClipAnimation = formEl.animate([
            {
                clipPath: `inset(0px ${endForm.width - start.width}px ${endForm.height - start.height}px 0px)`,
            },
            { clipPath: "inset(0px)" },
        ], {
            duration: DIALOG_MORPH_DURATION_MS,
            easing: DIALOG_MORPH_EASING,
            fill: "both",
        });
        dialogMorphAnimations = [
            shapeAnimation,
            labelAnimation,
            formAnimation,
            formPositionAnimation,
            formClipAnimation,
        ];
        focusDialogForMode(mode);
        shapeAnimation.onfinish = () => {
            finishDialogMorph(true);
        };
    }
    function openDialog(mode, morphFrom) {
        dialogMode = mode;
        clearDialogError();
        setIconGridExpanded(false);
        if (mode.kind === "create") {
            dialogTitleEl.textContent = "Add task";
            btnSaveEl.textContent = "Add task";
            btnDeleteEl.hidden = true;
            fieldNameEl.value = "";
            fieldIconEl.value = "";
            fieldStartEl.value = formatTime(mode.defaultStartMin);
            fieldDurationEl.value = formatDurationInput(mode.defaultDurationMin);
            fieldDurationEl.disabled = false;
        }
        else if (mode.kind === "edit-task") {
            const task = state.tasks.find((item) => item.id === mode.taskId);
            if (!task)
                return;
            dialogTitleEl.textContent = "Edit task";
            btnSaveEl.textContent = "Save";
            btnDeleteEl.hidden = false;
            fieldNameEl.value = task.name;
            fieldIconEl.value = takeSingleIcon(task.icon);
            fieldStartEl.value = formatTime(task.startMin);
            fieldDurationEl.value = formatDurationInput(task.durationMin);
            fieldDurationEl.disabled = false;
        }
        else if (mode.kind === "edit-start") {
            dialogTitleEl.textContent = "Edit start of day";
            btnSaveEl.textContent = "Save";
            btnDeleteEl.hidden = true;
            fieldNameEl.value = state.startLabel;
            fieldIconEl.value = takeSingleIcon(state.startIcon);
            fieldStartEl.value = formatTime(state.startOfDayMin);
            fieldDurationEl.value = "0:00";
            fieldDurationEl.disabled = true;
        }
        else {
            dialogTitleEl.textContent = "Edit end of day";
            btnSaveEl.textContent = "Save";
            btnDeleteEl.hidden = true;
            fieldNameEl.value = state.endLabel;
            fieldIconEl.value = takeSingleIcon(state.endIcon);
            fieldStartEl.value = formatTime(state.endOfDayMin);
            fieldDurationEl.value = "0:00";
            fieldDurationEl.disabled = true;
        }
        renderIconPicker();
        updateIconSelectionUI();
        updateDurationHint();
        if (!dialogEl.open) {
            dialogEl.showModal();
            if (morphFrom && mode.kind === "create") {
                animateDialogFromButton(morphFrom, mode);
                return;
            }
        }
        focusDialogForMode(mode);
    }
    function closeDialog() {
        dialogMode = null;
        clearDialogError();
        if (dialogEl.open) {
            finishDialogMorph();
            dialogEl.close();
        }
    }
    function handleFormSubmit(event) {
        event.preventDefault();
        if (!dialogMode)
            return;
        clearDialogError();
        const name = fieldNameEl.value.trim();
        const icon = takeSingleIcon(fieldIconEl.value);
        const startMin = parseTime(fieldStartEl.value);
        if (!name) {
            showDialogError("Please enter a name.");
            fieldNameEl.focus();
            return;
        }
        if (startMin === null) {
            showDialogError("Please enter a valid start time.");
            fieldStartEl.focus();
            return;
        }
        if (dialogMode.kind === "edit-start") {
            const check = validateBoundaryStart(state, startMin);
            if (!check.ok) {
                showDialogError(check.error ?? "Invalid start time.");
                return;
            }
            if (icon)
                recordRecentIcon(icon);
            state = {
                ...state,
                startOfDayMin: startMin,
                startLabel: name,
                startIcon: icon,
            };
            saveState(state);
            closeDialog();
            renderTimeline();
            return;
        }
        if (dialogMode.kind === "edit-end") {
            const check = validateBoundaryEnd(state, startMin);
            if (!check.ok) {
                showDialogError(check.error ?? "Invalid end time.");
                return;
            }
            if (icon)
                recordRecentIcon(icon);
            state = {
                ...state,
                endOfDayMin: startMin,
                endLabel: name,
                endIcon: icon,
            };
            saveState(state);
            closeDialog();
            renderTimeline();
            return;
        }
        const durationMin = parseDuration(fieldDurationEl.value);
        if (durationMin === null) {
            showDialogError("Enter duration as H:MM (e.g. 1:30) or minutes (e.g. 45).");
            fieldDurationEl.focus();
            return;
        }
        const excludeId = dialogMode.kind === "edit-task" ? dialogMode.taskId : null;
        const check = validateTaskPlacement(state, startMin, durationMin, excludeId);
        if (!check.ok) {
            showDialogError(check.error ?? "Invalid time slot.", check.fitMaxMin);
            return;
        }
        if (icon)
            recordRecentIcon(icon);
        if (dialogMode.kind === "create") {
            const newTask = {
                id: generateId(),
                name,
                icon,
                startMin,
                durationMin,
                colorIndex: pickNextColorIndex(state.tasks),
            };
            state = {
                ...state,
                tasks: sortTasks([...state.tasks, newTask]),
            };
        }
        else {
            const targetId = dialogMode.taskId;
            state = {
                ...state,
                tasks: sortTasks(state.tasks.map((task) => task.id === targetId
                    ? { ...task, name, icon, startMin, durationMin }
                    : task)),
            };
        }
        saveState(state);
        closeDialog();
        renderTimeline();
    }
    function handleDeleteTask() {
        if (!dialogMode || dialogMode.kind !== "edit-task")
            return;
        const targetId = dialogMode.taskId;
        state = {
            ...state,
            tasks: state.tasks.filter((task) => task.id !== targetId),
        };
        saveState(state);
        closeDialog();
        renderTimeline();
    }
    // ---------------------------------------------------------------------------
    // Event Wiring & Init
    // ---------------------------------------------------------------------------
    formEl.addEventListener("submit", handleFormSubmit);
    btnDeleteEl.addEventListener("click", handleDeleteTask);
    btnCancelEl.addEventListener("click", closeDialog);
    btnDialogCloseEl.addEventListener("click", closeDialog);
    btnToggleIconsEl.addEventListener("click", () => {
        setIconGridExpanded(iconGridPanelEl.hidden);
    });
    btnFitMaxEl.addEventListener("click", () => {
        if (activeFitMaxMin === null)
            return;
        fieldDurationEl.value = formatDurationInput(activeFitMaxMin);
        clearDialogError();
        updateDurationHint();
        fieldDurationEl.focus();
    });
    btnFitUndoEl.addEventListener("click", closeFitDialog);
    btnFitResizeEl.addEventListener("click", () => {
        if (!pendingFitMove)
            return;
        const { taskId, newStartMin, newDurationMin } = pendingFitMove;
        closeFitDialog();
        state = {
            ...state,
            tasks: sortTasks(state.tasks.map((item) => item.id === taskId
                ? { ...item, startMin: newStartMin, durationMin: newDurationMin }
                : item)),
        };
        saveState(state);
        renderTimeline();
    });
    fitDialogEl.addEventListener("click", (event) => {
        if (event.target === fitDialogEl) {
            closeFitDialog();
        }
    });
    fitDialogEl.addEventListener("close", () => {
        pendingFitMove = null;
    });
    fieldIconEl.addEventListener("focus", () => fieldIconEl.select());
    fieldIconEl.addEventListener("click", () => fieldIconEl.select());
    fieldIconEl.addEventListener("compositionstart", () => {
        isComposingIcon = true;
    });
    fieldIconEl.addEventListener("compositionend", () => {
        isComposingIcon = false;
        clampIconInput();
    });
    fieldIconEl.addEventListener("input", clampIconInput);
    fieldStartEl.addEventListener("input", () => {
        clearDialogError();
        updateDurationHint();
    });
    fieldDurationEl.addEventListener("input", () => {
        clearDialogError();
        updateDurationHint();
    });
    fieldNameEl.addEventListener("input", clearDialogError);
    dialogEl.addEventListener("click", (event) => {
        if (event.target === dialogEl) {
            closeDialog();
        }
    });
    dialogEl.addEventListener("close", () => {
        finishDialogMorph();
        dialogMode = null;
    });
    btnSampleEl.addEventListener("click", () => {
        state = createSampleState();
        saveState(state);
        renderTimeline();
    });
    btnClearEl.addEventListener("click", () => {
        if (state.tasks.length === 0)
            return;
        state = { ...state, tasks: [] };
        saveState(state);
        renderTimeline();
    });
    renderTimeline();
})();
