/**
 * Parses a YYYY-MM-DD string as LOCAL midnight, not UTC midnight.
 */
export function parseLocalDate(str) {
    const [y, m, d] = str.split("-").map(Number);
    return new Date(y, m - 1, d);
}

/**
 * Formats a Date object as a YYYY-MM-DD string in local time.
 */
export function toDateString(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

/**
 * Counts non-break days between two dates (inclusive of start, exclusive of end).
 */
function countStudyDays(fromDate, toDate, breakDays) {
    let count = 0;
    const cur = new Date(fromDate);
    cur.setHours(0, 0, 0, 0);
    const end = new Date(toDate);
    end.setHours(0, 0, 0, 0);
    while (cur < end) {
        if (!breakDays.includes(cur.getDay())) count++;
        cur.setDate(cur.getDate() + 1);
    }
    return count;
}

/**
 * Generates a study schedule.
 *
 * Key behaviour changes vs original:
 *  - Subjects whose deadline has passed are NO LONGER silently dropped.
 *    They are scheduled past their deadline and flagged with overDeadline:true
 *    on their tasks, so the UI can warn the user.
 *  - Returns { schedule, warnings } instead of just schedule.
 *    warnings: Array of { subjectId, name, deadline, remainingHours, studyDaysLeft, hoursPerDay }
 *    — one entry per subject that cannot finish before its deadline.
 *
 * @param {Array}  subjects
 * @param {number} hoursPerDay
 * @param {Date}   startDate
 * @param {Array}  breakDays    - day-of-week ints (0=Sun … 6=Sat) to skip
 * @returns {{ schedule: Array, warnings: Array }}
 */
export function generateSchedule(subjects, hoursPerDay = 6, startDate = new Date(), breakDays = []) {
    const schedule = [];
    const warnings = [];

    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);
    const today = new Date(start);

    // Build working copy — include ALL subjects with remaining hours,
    // even those past their deadline (we will schedule them and flag them).
    const temp = subjects
        .filter(s => (s.totalHours - (s.completedHours || 0)) > 0)
        .map(s => ({
            ...s,
            remainingHours: s.totalHours - (s.completedHours || 0),
        }));

    if (temp.length === 0) return { schedule, warnings };

    // Sort: soonest deadline first, then highest priority.
    temp.sort((a, b) =>
        parseLocalDate(a.deadline) - parseLocalDate(b.deadline) || b.priority - a.priority
    );

    // Pre-check: which subjects cannot finish before their deadline?
    temp.forEach(sub => {
        const dl = parseLocalDate(sub.deadline);
        dl.setHours(23, 59, 59, 999);
        if (dl < today) {
            // Already past deadline
            warnings.push({
                subjectId: sub.id,
                name: sub.name,
                deadline: sub.deadline,
                remainingHours: sub.remainingHours,
                studyDaysLeft: 0,
                hoursPerDay,
                reason: "past",
            });
        } else {
            const studyDaysLeft = countStudyDays(today, dl, breakDays);
            const maxPossible = studyDaysLeft * hoursPerDay;
            if (sub.remainingHours > maxPossible) {
                warnings.push({
                    subjectId: sub.id,
                    name: sub.name,
                    deadline: sub.deadline,
                    remainingHours: sub.remainingHours,
                    studyDaysLeft,
                    hoursPerDay,
                    reason: "insufficient",
                    shortfall: sub.remainingHours - maxPossible,
                });
            }
        }
    });

    let iterations = 0;
    const MAX_DAYS = 365;

    while (iterations < MAX_DAYS) {
        iterations++;

        if (breakDays.includes(today.getDay())) {
            today.setDate(today.getDate() + 1);
            continue;
        }

        const dateStr = toDateString(today);
        const dayPlan = { date: dateStr, tasks: [] };
        let availableHours = hoursPerDay;

        for (const subject of temp) {
            if (subject.remainingHours <= 0) continue;

            const dl = parseLocalDate(subject.deadline);
            dl.setHours(23, 59, 59, 999);

            // Flag task as over-deadline but still schedule it.
            const isOverDeadline = today > dl;

            const allocated = Math.min(availableHours, subject.remainingHours);
            if (allocated > 0) {
                dayPlan.tasks.push({
                    subjectId: subject.id,
                    name: subject.name,
                    hours: allocated,
                    loggedHours: null,
                    overDeadline: isOverDeadline,
                });
                subject.remainingHours -= allocated;
                availableHours -= allocated;
            }

            if (availableHours <= 0) break;
        }

        if (dayPlan.tasks.length === 0) break;

        schedule.push(dayPlan);
        today.setDate(today.getDate() + 1);

        if (temp.every(s => s.remainingHours <= 0)) break;
    }

    return { schedule, warnings };
}

/**
 * Given the current schedule and a day being missed, returns which subjects
 * will breach their deadline as a result of losing that day.
 *
 * Used by the UI to warn the user before they confirm a miss.
 *
 * @param {Array}  schedule
 * @param {string} missDateStr   - YYYY-MM-DD of the day being missed
 * @param {Array}  subjects
 * @param {number} hoursPerDay
 * @param {Array}  breakDays
 * @returns {Array} - subject names that will breach deadline
 */
export function getMissDayImpact(schedule, missDateStr, subjects, hoursPerDay, breakDays) {
    const impacted = [];

    const missedDay = schedule.find(d => d.date === missDateStr);
    if (!missedDay) return impacted;

    // Group hours being lost per subject on the missed day
    const lostHours = {};
    missedDay.tasks.forEach(task => {
        if (!task.overDeadline) { // only count hours that were within deadline
            lostHours[task.subjectId] = (lostHours[task.subjectId] || 0) + task.hours;
        }
    });

    Object.entries(lostHours).forEach(([subjectId, lost]) => {
        const sub = subjects.find(s => s.id === parseInt(subjectId));
        if (!sub) return;

        const dl = parseLocalDate(sub.deadline);
        dl.setHours(23, 59, 59, 999);

        // Days available after the miss to reschedule
        const afterMiss = parseLocalDate(missDateStr);
        afterMiss.setDate(afterMiss.getDate() + 1);
        afterMiss.setHours(0, 0, 0, 0);

        const studyDaysAfter = countStudyDays(afterMiss, dl, breakDays);

        // Current remaining after the missed day's tasks are dropped back in
        const completedSoFar = sub.completedHours || 0;

        // Hours already scheduled BEFORE the miss in not-yet-done days
        const alreadyLockedBefore = schedule
            .filter(d => d.date < missDateStr && !d.completed)
            .flatMap(d => d.tasks)
            .filter(t => t.subjectId === parseInt(subjectId))
            .reduce((s, t) => s + t.hours, 0);

        const remainingAfterMiss = sub.totalHours - completedSoFar - alreadyLockedBefore;
        const maxFit = studyDaysAfter * hoursPerDay;

        if (remainingAfterMiss > maxFit) {
            impacted.push({
                name: sub.name,
                deadline: sub.deadline,
                shortfall: +(remainingAfterMiss - maxFit).toFixed(1),
            });
        }
    });

    return impacted;
}