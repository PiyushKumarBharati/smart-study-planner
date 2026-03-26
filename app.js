import { generateSchedule, parseLocalDate, toDateString } from "./scheduler.js";
import { saveData, loadData } from "./storage.js";
import {
    renderSubjects,
    renderSchedule,
    renderUrgencyBanners,
    renderAnalytics,
    getSubjectColor,
    showToast,
} from "./ui.js";

// ─── State ────────────────────────────────────────────────────────────────────
let subjects  = loadData("ssp_subjects", []);
let schedule  = loadData("ssp_schedule", []);
let warnings  = loadData("ssp_warnings", []);
let studyLog  = loadData("ssp_studylog", {});
let settings  = loadData("ssp_settings", { hoursPerDay: 6, breakDays: [] });
let nextId    = loadData("ssp_next_id", 1);   // stable incrementing ID counter

// ─── Persist ──────────────────────────────────────────────────────────────────
function saveAll() {
    saveData("ssp_subjects", subjects);
    saveData("ssp_schedule", schedule);
    saveData("ssp_warnings", warnings);
    saveData("ssp_studylog", studyLog);
    saveData("ssp_settings", settings);
    saveData("ssp_next_id",  nextId);
}

// ─── Render all ───────────────────────────────────────────────────────────────
function renderAll() {
    renderSubjects(subjects, settings.hoursPerDay, openEditModal, handleDeleteSubject);
    renderUrgencyBanners(warnings);
    renderSchedule(
        schedule, subjects, warnings,
        settings.hoursPerDay, settings.breakDays,
        handleMissDay, handleMarkDone
    );

    const activeTab = document.querySelector(".tab-btn.active")?.dataset?.tab;
    if (activeTab === "analytics") renderAnalytics(subjects, schedule, studyLog);

    updateHeaderStats();
}

// ─── Header stats ─────────────────────────────────────────────────────────────
function updateHeaderStats() {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let streak = 0;
    for (let i = 0; i < 365; i++) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        if (studyLog[toDateString(d)]) streak++;
        else if (i > 0) break;
    }
    document.getElementById("stat-subjects").textContent = subjects.length;
    document.getElementById("stat-days").textContent     = schedule.length;
    document.getElementById("stat-streak").textContent   = streak;
}

// ─── Warn toasts ──────────────────────────────────────────────────────────────
function announceWarnings(ws) {
    if (!ws || ws.length === 0) return;
    ws.forEach((w, i) => {
        setTimeout(() => {
            if (w.reason === "past") {
                showToast(`⚠ ${w.name}: deadline passed — ${w.remainingHours}h scheduled past deadline`, 4000);
            } else {
                showToast(`⚠ ${w.name}: ${w.shortfall}h will spill past deadline (${w.studyDaysLeft} study days left)`, 4000);
            }
        }, i * 600);
    });
}

// ─── Core schedule regeneration ───────────────────────────────────────────────
// Single shared helper used by Generate button, settings changes, miss day,
// and mark done. Starts always from today so completed days are never touched.
function runGenerate(silent = false) {
    if (subjects.length === 0) return;

    const start = new Date();
    start.setHours(0, 0, 0, 0);

    const result = generateSchedule(subjects, settings.hoursPerDay, start, settings.breakDays);
    schedule = result.schedule;
    warnings = result.warnings;

    saveAll();
    renderAll();

    if (!silent) {
        if (schedule.length > 0) {
            showToast(`✓ Schedule generated — ${schedule.length} days`);
            announceWarnings(warnings);
        } else {
            showToast("⚠ Nothing to schedule (check deadlines / completed hours)");
        }
    } else {
        announceWarnings(warnings);
    }
}

// ─── Subject form ─────────────────────────────────────────────────────────────
let selectedPriority = 3;
let addBtnBusy = false;

setPriorityUI(selectedPriority, "add");

document.getElementById("add-subject-btn").addEventListener("click", () => {
    if (addBtnBusy) return;

    const nameEl     = document.getElementById("subject-name");
    const hoursEl    = document.getElementById("subject-hours");
    const deadlineEl = document.getElementById("subject-deadline");

    const name     = nameEl.value.trim();
    const hours    = parseFloat(hoursEl.value);
    const deadline = deadlineEl.value;

    if (!name)               return showToast("⚠ Enter a subject name");
    if (!hours || hours < 1) return showToast("⚠ Enter valid total hours");
    if (!deadline)           return showToast("⚠ Pick a deadline");

    const dl  = parseLocalDate(deadline);
    const now = new Date(); now.setHours(0, 0, 0, 0);
    if (dl < now) return showToast("⚠ Deadline is in the past");

    addBtnBusy = true;
    setTimeout(() => { addBtnBusy = false; }, 400);

    // Use stable incrementing ID instead of Date.now() to prevent
    // duplicates when two subjects are added within the same millisecond.
    subjects.push({
        id:             nextId++,
        name,
        totalHours:     hours,
        completedHours: 0,
        deadline,
        priority:       selectedPriority,
        color:          getSubjectColor(subjects.length),
    });

    saveAll();
    renderAll();

    nameEl.value = hoursEl.value = deadlineEl.value = "";
    selectedPriority = 3;
    setPriorityUI(3, "add");
    showToast("✓ Subject added");
});

function setPriorityUI(val, prefix) {
    document.querySelectorAll(`#${prefix}-priority-select .star`).forEach(s => {
        s.classList.toggle("active", parseInt(s.dataset.val) <= val);
    });
}

document.querySelectorAll("#add-priority-select .star").forEach(star => {
    star.addEventListener("click", () => {
        selectedPriority = parseInt(star.dataset.val);
        setPriorityUI(selectedPriority, "add");
    });
});

// ─── Settings ─────────────────────────────────────────────────────────────────
const hoursSlider = document.getElementById("hours-slider");
const hoursLabel  = document.getElementById("hours-label");

hoursSlider.value = settings.hoursPerDay;
hoursLabel.textContent = settings.hoursPerDay + "h";
settings.breakDays.forEach(d => {
    document.querySelector(`.break-day-btn[data-dow="${d}"]`)?.classList.add("off");
});

// Debounce so rapid slider drags don't fire a full regeneration on every tick.
let sliderDebounce = null;
hoursSlider.addEventListener("input", () => {
    settings.hoursPerDay = parseInt(hoursSlider.value);
    hoursLabel.textContent = settings.hoursPerDay + "h";
    saveAll();

    // Auto-regenerate only if a schedule already exists.
    if (schedule.length > 0) {
        clearTimeout(sliderDebounce);
        sliderDebounce = setTimeout(() => {
            runGenerate(true);
            showToast(`⚙ Daily hours updated to ${settings.hoursPerDay}h — schedule rebuilt`);
        }, 400);
    }
});

document.querySelectorAll(".break-day-btn").forEach(btn => {
    btn.addEventListener("click", () => {
        const dow = parseInt(btn.dataset.dow);
        const idx = settings.breakDays.indexOf(dow);
        if (idx === -1) { settings.breakDays.push(dow); btn.classList.add("off"); }
        else            { settings.breakDays.splice(idx, 1); btn.classList.remove("off"); }
        saveAll();

        // Auto-regenerate only if a schedule already exists.
        if (schedule.length > 0) {
            runGenerate(true);
            showToast("⚙ Break days updated — schedule rebuilt");
        }
    });
});

// ─── Generate button ──────────────────────────────────────────────────────────
document.getElementById("generate-btn").addEventListener("click", () => {
    if (subjects.length === 0) return showToast("⚠ Add at least one subject first");
    runGenerate(false);
});

// ─── Miss day ─────────────────────────────────────────────────────────────────
function handleMissDay(dateStr) {
    const idx = schedule.findIndex(d => d.date === dateStr);
    if (idx === -1) return;

    const daysBefore = schedule.slice(0, idx);

    // Hours in daysBefore that are planned-but-not-done must not be re-assigned.
    const pendingHours = {};
    daysBefore.forEach(day => {
        if (day.completed) return;
        day.tasks.forEach(task => {
            pendingHours[task.subjectId] = (pendingHours[task.subjectId] || 0) + task.hours;
        });
    });

    const subjectsForRegen = subjects.map(sub => ({
        ...sub,
        completedHours: (sub.completedHours || 0) + (pendingHours[sub.id] || 0),
    }));

    const newStart = parseLocalDate(dateStr);
    newStart.setDate(newStart.getDate() + 1);
    newStart.setHours(0, 0, 0, 0);

    const result = generateSchedule(
        subjectsForRegen,
        settings.hoursPerDay,
        newStart,
        settings.breakDays
    );

    schedule = [...daysBefore, ...result.schedule];
    warnings = result.warnings;

    saveAll();
    renderAll();

    const label = newStart.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    showToast(`📅 Day missed — rescheduled from ${label}`);
    announceWarnings(warnings);
}

// ─── Mark day done ────────────────────────────────────────────────────────────
function handleMarkDone(dateStr, loggedMap) {
    const dayIdx = schedule.findIndex(d => d.date === dateStr);
    if (dayIdx === -1) return;

    const day = schedule[dayIdx];

    // 1. Flush logged hours into subjects[].completedHours.
    day.tasks.forEach(task => {
        const logged = loggedMap[task.subjectId] ?? task.hours;
        task.loggedHours = logged;
        const sub = subjects.find(s => s.id === task.subjectId);
        if (sub) {
            sub.completedHours = Math.min(sub.totalHours, (sub.completedHours || 0) + logged);
        }
    });

    day.completed = true;
    studyLog[dateStr] = true;

    // 2. Reschedule everything after this day so under-logged hours are
    //    redistributed. Uses the same pattern as handleMissDay.
    //
    //    Keep this day (now completed) and all days before it.
    //    Compute pending hours from any not-yet-done days in that kept slice
    //    so the scheduler doesn't double-assign them.
    const keptDays = schedule.slice(0, dayIdx + 1); // includes the just-completed day

    const pendingHours = {};
    keptDays.forEach(d => {
        if (d.completed) return; // already in completedHours
        d.tasks.forEach(task => {
            pendingHours[task.subjectId] = (pendingHours[task.subjectId] || 0) + task.hours;
        });
    });

    const subjectsForRegen = subjects.map(sub => ({
        ...sub,
        completedHours: (sub.completedHours || 0) + (pendingHours[sub.id] || 0),
    }));

    const newStart = parseLocalDate(dateStr);
    newStart.setDate(newStart.getDate() + 1);
    newStart.setHours(0, 0, 0, 0);

    const result = generateSchedule(
        subjectsForRegen,
        settings.hoursPerDay,
        newStart,
        settings.breakDays
    );

    schedule = [...keptDays, ...result.schedule];
    warnings = result.warnings;

    saveAll();
    renderAll();
    showToast("✓ Day logged!");
    announceWarnings(warnings);
}

// ─── Delete subject ───────────────────────────────────────────────────────────
function handleDeleteSubject(id) {
    if (!confirm("Remove this subject? This cannot be undone.")) return;
    subjects = subjects.filter(s => s.id !== id);
    schedule = schedule
        .map(day => ({ ...day, tasks: day.tasks.filter(t => t.subjectId !== id) }))
        .filter(day => day.tasks.length > 0);
    warnings = warnings.filter(w => w.subjectId !== id);
    saveAll();
    renderAll();
    showToast("✓ Subject removed");
}

// ─── Edit modal ───────────────────────────────────────────────────────────────
let editingId    = null;
let editPriority = 3;

function openEditModal(id) {
    const sub = subjects.find(s => s.id === id);
    if (!sub) return;
    editingId    = id;
    editPriority = sub.priority;
    document.getElementById("edit-name").value     = sub.name;
    document.getElementById("edit-hours").value    = sub.totalHours;
    document.getElementById("edit-deadline").value = sub.deadline;
    setPriorityUI(editPriority, "edit");
    document.getElementById("edit-modal").classList.add("open");
}

document.querySelectorAll("#edit-priority-select .star").forEach(star => {
    star.addEventListener("click", () => {
        editPriority = parseInt(star.dataset.val);
        setPriorityUI(editPriority, "edit");
    });
});

document.getElementById("edit-save-btn").addEventListener("click", () => {
    const name     = document.getElementById("edit-name").value.trim();
    const hours    = parseFloat(document.getElementById("edit-hours").value);
    const deadline = document.getElementById("edit-deadline").value;
    if (!name || !hours || hours < 1 || !deadline) return showToast("⚠ Fill in all fields");

    const sub = subjects.find(s => s.id === editingId);
    if (!sub) return;

    sub.name     = name;
    sub.deadline = deadline;
    sub.priority = editPriority;
    if (hours < sub.totalHours) sub.completedHours = Math.min(sub.completedHours || 0, hours);
    sub.totalHours = hours;

    schedule.forEach(day => {
        day.tasks.forEach(task => { if (task.subjectId === editingId) task.name = name; });
    });

    closeEditModal();
    saveAll();
    renderAll();
    showToast("✓ Subject updated");
});

document.getElementById("edit-cancel-btn").addEventListener("click", closeEditModal);
document.getElementById("edit-modal").addEventListener("click", e => {
    if (e.target === e.currentTarget) closeEditModal();
});

function closeEditModal() {
    document.getElementById("edit-modal").classList.remove("open");
    editingId = null;
}

// ─── Tabs ─────────────────────────────────────────────────────────────────────
document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const tab = btn.dataset.tab;
        document.querySelectorAll(".tab-panel").forEach(p => {
            p.style.display = p.dataset.panel === tab ? "" : "none";
        });
        if (tab === "analytics") renderAnalytics(subjects, schedule, studyLog);
    });
});

// ─── Init ─────────────────────────────────────────────────────────────────────
renderAll();
