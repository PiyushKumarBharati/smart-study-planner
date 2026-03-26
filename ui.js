import { parseLocalDate, toDateString, getMissDayImpact } from "./scheduler.js";

// ─── Colour palette ───────────────────────────────────────────────────────────
const SUBJECT_COLORS = [
    "#7c6af7", "#f7a26a", "#6af7a2", "#f76a6a",
    "#6ac4f7", "#f76af2", "#f7e26a", "#6af7c4",
];

export function getSubjectColor(index) {
    return SUBJECT_COLORS[index % SUBJECT_COLORS.length];
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function daysUntil(deadlineStr) {
    const dl = parseLocalDate(deadlineStr);
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return Math.ceil((dl - now) / 86_400_000);
}

function formatDate(dateStr) {
    const d = parseLocalDate(dateStr);
    return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function formatDeadline(deadlineStr) {
    return parseLocalDate(deadlineStr).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// ─── renderSubjects ───────────────────────────────────────────────────────────
export function renderSubjects(subjects, hoursPerDay, onEdit, onDelete) {
    const list = document.getElementById("subject-list");
    list.innerHTML = "";

    if (subjects.length === 0) {
        list.innerHTML = `<p class="empty-hint">No subjects yet — add one above.</p>`;
        return;
    }

    subjects.forEach((sub, idx) => {
        const color     = sub.color || getSubjectColor(idx);
        const completed = sub.completedHours || 0;
        const pct       = sub.totalHours > 0
            ? Math.min(100, Math.round((completed / sub.totalHours) * 100))
            : 0;
        const days      = daysUntil(sub.deadline);
        const remaining = sub.totalHours - completed;
        const feasibility = days > 0 ? remaining / days : Infinity;

        const isFinished = pct >= 100;
        const isUrgent   = !isFinished && days <= 2;
        const isWarning  = !isFinished && !isUrgent && (days <= 7 || feasibility > hoursPerDay * 0.9);

        const urgencyTag = isFinished ? `<span class="tag tag-done">✓ done</span>`
                         : isUrgent   ? `<span class="tag tag-urgent">⚠ urgent</span>`
                         : isWarning  ? `<span class="tag tag-warn">⏳ tight</span>`
                         : "";

        const li = document.createElement("li");
        li.className = `subject-item${isUrgent ? " urgent" : isWarning ? " warning" : isFinished ? " finished" : ""}`;
        li.dataset.id = sub.id;
        li.innerHTML = `
            <div class="subject-row">
                <span class="subject-dot" style="background:${color}"></span>
                <div class="subject-info">
                    <strong class="subject-name">${sub.name}</strong>
                    <span class="subject-meta">
                        <span class="tag tag-default">${sub.totalHours}h</span>
                        <span class="tag tag-default">P${sub.priority}</span>
                        <span class="tag ${days < 0 ? "tag-urgent" : "tag-default"}">${days < 0 ? "overdue" : days + "d left"}</span>
                        ${urgencyTag}
                    </span>
                </div>
                <div class="subject-actions">
                    <button class="icon-btn edit-btn" data-id="${sub.id}" title="Edit">✏</button>
                    <button class="icon-btn del-btn"  data-id="${sub.id}" title="Delete">✕</button>
                </div>
            </div>
            <div class="progress-wrap">
                <div class="progress-bar">
                    <div class="progress-fill ${isFinished ? "fill-done" : isUrgent ? "fill-urgent" : ""}"
                         style="width:${pct}%;background:${isFinished ? "" : color}"></div>
                </div>
                <span class="progress-label">${completed}h / ${sub.totalHours}h (${pct}%)</span>
            </div>
        `;

        li.querySelector(".edit-btn").addEventListener("click", () => onEdit(sub.id));
        li.querySelector(".del-btn").addEventListener("click",  () => onDelete(sub.id));
        list.appendChild(li);
    });
}

// ─── renderUrgencyBanners ─────────────────────────────────────────────────────
// Now driven by the warnings array from generateSchedule instead of recalculating.
export function renderUrgencyBanners(warnings) {
    const container = document.getElementById("urgency-banners");
    if (!container) return;
    container.innerHTML = "";

    warnings.forEach(w => {
        if (w.reason === "past") {
            container.innerHTML += `
                <div class="banner banner-danger">
                    ⚠ <strong>${w.name}</strong> — deadline passed, ${w.remainingHours}h still unfinished. Scheduled past deadline.
                </div>`;
        } else if (w.reason === "insufficient") {
            const needed = w.studyDaysLeft > 0
                ? (w.remainingHours / w.studyDaysLeft).toFixed(1)
                : "∞";
            container.innerHTML += `
                <div class="banner banner-warn">
                    ⏳ <strong>${w.name}</strong> — ${w.remainingHours}h remaining but only ${w.studyDaysLeft} study day${w.studyDaysLeft === 1 ? "" : "s"} until deadline.
                    Need ${needed}h/day (limit: ${w.hoursPerDay}h). Will spill ${w.shortfall}h past deadline.
                </div>`;
        }
    });
}

// ─── renderSchedule ───────────────────────────────────────────────────────────
/**
 * @param {Array}    schedule
 * @param {Array}    subjects
 * @param {Array}    warnings        - from generateSchedule, for overDeadline annotation
 * @param {number}   hoursPerDay
 * @param {Array}    breakDays
 * @param {Function} onMissDay       - (dateStr) => void
 * @param {Function} onMarkDone      - (dateStr, loggedMap) => void
 */
export function renderSchedule(schedule, subjects, warnings, hoursPerDay, breakDays, onMissDay, onMarkDone) {
    const container = document.getElementById("schedule-container");
    container.innerHTML = "";

    if (!schedule || schedule.length === 0) {
        container.innerHTML = `<p class="empty-hint">No schedule yet — hit <strong>Generate Plan</strong>.</p>`;
        return;
    }

    const todayStr   = toDateString(new Date());
    const subjectMap = Object.fromEntries(
        subjects.map((s, i) => [s.id, { ...s, color: s.color || getSubjectColor(i) }])
    );

    // Pre-compute miss-day impact for every non-complete day once, outside the
    // loop, so getMissDayImpact is not called O(n) times per render.
    const impactCache = new Map();
    schedule.forEach(day => {
        if (!day.completed) {
            impactCache.set(day.date, getMissDayImpact(schedule, day.date, subjects, hoursPerDay, breakDays));
        }
    });

    schedule.forEach(day => {
        const isToday    = day.date === todayStr;
        const isPast     = day.date < todayStr;
        const isComplete = !!day.completed;
        const totalHours = day.tasks.reduce((s, t) => s + t.hours, 0);

        const div = document.createElement("div");
        div.className = `day-card${isToday ? " day-today" : ""}${isComplete ? " day-done" : ""}`;
        div.dataset.date = day.date;

        const badge = isComplete ? `<span class="badge badge-done">✓ Done</span>`
                    : isToday    ? `<span class="badge badge-today">Today</span>`
                    : "";

        // ── Task rows ──
        const tasksHTML = day.tasks.map(task => {
            const sub    = subjectMap[task.subjectId] || {};
            const color  = sub.color || "#7c6af7";
            const logged = task.loggedHours != null ? task.loggedHours : "";

            // Over-deadline indicator on the task itself
            const overTag = task.overDeadline
                ? `<span class="tag tag-over-deadline" title="Scheduled past deadline for ${sub.name}">past deadline</span>`
                : "";

            return `
                <div class="task-row${task.overDeadline ? " task-over-deadline" : ""}">
                    <span class="task-accent" style="background:${color}${task.overDeadline ? ";opacity:0.4" : ""}"></span>
                    <div class="task-info">
                        <span class="task-name">${task.name} ${overTag}</span>
                        <span class="task-planned">${task.hours}h planned${task.loggedHours != null ? ` · ${task.loggedHours}h logged` : ""}</span>
                    </div>
                    <label class="actual-label">
                        Actual
                        <input
                            type="number"
                            class="actual-input"
                            min="0"
                            max="${task.hours * 3}"
                            step="0.5"
                            value="${logged !== "" ? logged : task.hours}"
                            data-subject-id="${task.subjectId}"
                            ${isComplete ? "disabled" : ""}
                        />h
                    </label>
                </div>`;
        }).join("");

        // ── Miss day button with hover warning ──
        let missBtnHTML = "";
        if (!isComplete) {
            // Look up pre-computed impact (avoids O(n²) calls per render).
            const impact = impactCache.get(day.date) || [];
            const hasImpact = impact.length > 0;

            const tooltipText = hasImpact
                ? "⚠ Missing this day will push past deadline: " +
                  impact.map(i => `${i.name} (${i.shortfall}h short)`).join(", ")
                : "Mark this day as missed and reschedule";

            missBtnHTML = `
                <div class="miss-btn-wrap">
                    <button
                        class="btn ${hasImpact ? "btn-miss-warn" : "btn-miss"} miss-btn"
                    >${hasImpact ? "⚠ Miss day" : "✕ Miss day"}</button>
                    ${hasImpact ? `<div class="miss-tooltip">${tooltipText}</div>` : ""}
                </div>`;
        }

        const actionsHTML = isComplete ? "" : `
            <div class="day-actions">
                ${(isToday || isPast) ? `<button class="btn btn-done mark-done-btn">✓ Mark done</button>` : ""}
                ${missBtnHTML}
            </div>`;

        div.innerHTML = `
            <div class="day-header">
                <div class="day-title">
                    <strong>${formatDate(day.date)}</strong>
                    <span class="day-total">${totalHours}h</span>
                    ${badge}
                </div>
                ${actionsHTML}
            </div>
            <div class="day-tasks">${tasksHTML}</div>
        `;

        const missBtn = div.querySelector(".miss-btn");
        if (missBtn) missBtn.addEventListener("click", () => onMissDay(day.date));

        const doneBtn = div.querySelector(".mark-done-btn");
        if (doneBtn) {
            doneBtn.addEventListener("click", () => {
                const loggedMap = {};
                div.querySelectorAll(".actual-input").forEach(input => {
                    const sid = parseInt(input.dataset.subjectId);
                    loggedMap[sid] = parseFloat(input.value) || 0;
                });
                onMarkDone(day.date, loggedMap);
            });
        }

        container.appendChild(div);
    });
}

// ─── renderAnalytics ─────────────────────────────────────────────────────────
export function renderAnalytics(subjects, schedule, studyLog) {
    const container = document.getElementById("analytics-container");
    if (!container) return;
    container.innerHTML = "";

    const totalHours     = subjects.reduce((s, sub) => s + sub.totalHours, 0);
    const completedHours = subjects.reduce((s, sub) => s + (sub.completedHours || 0), 0);
    const overallPct     = totalHours > 0 ? Math.round((completedHours / totalHours) * 100) : 0;

    const today = new Date(); today.setHours(0, 0, 0, 0);
    let streak = 0;
    for (let i = 0; i < 365; i++) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        if (studyLog[toDateString(d)]) streak++;
        else if (i > 0) break;
    }

    container.innerHTML = `
        <div class="analytics-grid">
            <div class="stat-box"><div class="stat-val">${subjects.length}</div><div class="stat-lbl">Subjects</div></div>
            <div class="stat-box"><div class="stat-val">${completedHours}h</div><div class="stat-lbl">Completed</div></div>
            <div class="stat-box"><div class="stat-val">${overallPct}%</div><div class="stat-lbl">Overall progress</div></div>
            <div class="stat-box"><div class="stat-val">${streak} 🔥</div><div class="stat-lbl">Day streak</div></div>
            <div class="stat-box"><div class="stat-val">${schedule.length}</div><div class="stat-lbl">Days planned</div></div>
        </div>
        <h3 class="section-title">Study streak — last 28 days</h3>
        <div class="streak-grid" id="streak-grid"></div>
        <h3 class="section-title" style="margin-top:20px;">Per-subject progress</h3>
        <div id="subject-bars"></div>
    `;

    const grid = document.getElementById("streak-grid");
    for (let i = 27; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        const str = toDateString(d);
        const dot = document.createElement("div");
        dot.className = "streak-dot" + (studyLog[str] ? " studied" : "") + (str === toDateString(today) ? " today-dot" : "");
        dot.title = str;
        grid.appendChild(dot);
    }

    const barsEl = document.getElementById("subject-bars");
    subjects.forEach((sub, idx) => {
        const color    = sub.color || getSubjectColor(idx);
        const done     = sub.completedHours || 0;
        const pct      = sub.totalHours > 0 ? Math.min(100, Math.round((done / sub.totalHours) * 100)) : 0;
        const days     = daysUntil(sub.deadline);
        const daysText = days < 0 ? "overdue" : `${days}d left`;
        barsEl.innerHTML += `
            <div class="subject-bar-row">
                <div class="subject-bar-header">
                    <span class="subject-bar-name" style="color:${color}">${sub.name}</span>
                    <span class="subject-bar-meta">${done}h / ${sub.totalHours}h &nbsp;·&nbsp; ${daysText}</span>
                </div>
                <div class="progress-bar" style="height:8px;margin:0">
                    <div class="progress-fill" style="width:${pct}%;background:${pct >= 100 ? "#6af7a2" : color}"></div>
                </div>
                <span class="progress-label">${pct}%</span>
            </div>
        `;
    });
}

// ─── showToast ────────────────────────────────────────────────────────────────
export function showToast(message, duration = 2500) {
    const existing = document.getElementById("toast");
    if (existing) existing.remove();

    const toast = document.createElement("div");
    toast.id = "toast";
    toast.textContent = message;
    document.body.appendChild(toast);

    requestAnimationFrame(() => toast.classList.add("toast-visible"));
    setTimeout(() => {
        toast.classList.remove("toast-visible");
        setTimeout(() => toast.remove(), 300);
    }, duration);
}
