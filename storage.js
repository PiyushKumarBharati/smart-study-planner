export function saveData(key, data) {
    try {
        localStorage.setItem(key, JSON.stringify(data));
    } catch (e) {
        console.warn("[storage] Failed to save:", key, e);
    }
}

export function loadData(key, fallback = []) {
    try {
        const raw = localStorage.getItem(key);
        if (raw === null) return fallback;
        return JSON.parse(raw);
    } catch (e) {
        console.warn("[storage] Failed to load:", key, e);
        return fallback;
    }
}

export function removeData(key) {
    try {
        localStorage.removeItem(key);
    } catch (e) {
        console.warn("[storage] Failed to remove:", key, e);
    }
}
