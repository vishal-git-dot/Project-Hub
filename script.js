// Project Hub — presentation redesign.
// Existing localStorage keys, project fields, CRUD operations, search, filters and detail navigation are preserved.

const DB_NAME = 'lattice_v8_final';
const THEME_KEY = 'theme_pref';
const TILE_COUNT_KEY = 'project_tile_columns';
const MIN_TILE_COUNT = 2;
const MAX_TILE_COUNT = 6;
let tileCount = MIN_TILE_COUNT;
const LAST_UPDATED_FALLBACK = '06 Oct 2026';

// GitHub Pages + GitHub Actions sync configuration.
// The site never stores a GitHub token in the browser. Saving a project
// creates a pre-filled GitHub issue; the repository workflow validates the
// issue author and appends the project to data.json.
const GITHUB_OWNER = 'vishal-git-dot';
const GITHUB_REPO = 'Project-Hub';
const GITHUB_BRANCH = 'main';
const DATA_URL = './data.json';
const SYNC_MARKER = '<!-- project-hub-sync:v1 -->';

let projects = [];
let lastFocusedElement = null;
let manageMode = false;

const grid = document.getElementById('project-grid');
const modal = document.getElementById('modal');
const form = document.getElementById('project-form');
const themeBtn = document.getElementById('theme-toggle');
const detailOverlay = document.getElementById('detail-overlay');
const searchInput = document.getElementById('search-input');
const loadingScreen = document.getElementById('loading-screen');
const emptyState = document.getElementById('empty-state');
const errorState = document.getElementById('error-state');
const errorMessage = document.getElementById('error-message');
const toastRegion = document.getElementById('toast-region');

const PLACEHOLDER_SVG = `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#6366f1"/><stop offset="1" stop-color="#c084fc"/></linearGradient></defs>
  <rect width="1200" height="800" fill="#111118"/>
  <circle cx="940" cy="120" r="300" fill="url(#g)" opacity=".22"/>
  <rect x="80" y="90" width="1040" height="620" rx="34" fill="#fff" opacity=".06"/>
  <text x="100" y="610" fill="#fff" font-family="Arial, sans-serif" font-size="54" font-weight="700">No Preview</text>
  <text x="100" y="660" fill="#a1a1aa" font-family="Arial, sans-serif" font-size="24">Add an image path to this project</text>
</svg>` )}`;

function safeStorageGet(key, fallback = null) {
    try {
        return localStorage.getItem(key) ?? fallback;
    } catch (error) {
        showToast('Browser storage is unavailable. Changes may not persist.', 'error');
        return fallback;
    }
}

function safeStorageSet(key, value) {
    try {
        localStorage.setItem(key, value);
        return true;
    } catch (error) {
        showToast('Could not save changes in browser storage.', 'error');
        return false;
    }
}

function sortProjectsNewestFirst() {
    projects.sort((a, b) => {
        const aId = Number(a.id);
        const bId = Number(b.id);
        if (Number.isFinite(aId) && Number.isFinite(bId)) return bId - aId;
        return 0;
    });
}

async function loadProjects() {
    try {
        // Legacy/browser data is kept as a fallback so every project already
        // entered on this browser remains visible during the migration.
        let localProjects = [];
        try {
            const raw = safeStorageGet(DB_NAME, '[]');
            const parsed = JSON.parse(raw || '[]');
            if (Array.isArray(parsed)) localProjects = parsed.filter(p => p && typeof p === 'object');
        } catch (error) {
            console.warn('Legacy local project data could not be read.', error);
        }

        let remoteProjects = [];
        try {
            const response = await fetch(`${DATA_URL}?v=${Date.now()}`, { cache: 'no-store' });
            if (!response.ok) throw new Error(`data.json returned ${response.status}`);
            const payload = await response.json();
            remoteProjects = Array.isArray(payload) ? payload : (Array.isArray(payload.projects) ? payload.projects : []);
        } catch (error) {
            // GitHub Pages may briefly serve the previous deployment. Local
            // data remains available rather than blanking the archive.
            if (localProjects.length) {
                projects = localProjects;
                sortProjectsNewestFirst();
                showToast('Online project data is unavailable. Showing your saved browser data.', 'error');
                return true;
            }
            throw error;
        }

        // Merge remote data with existing local data. Remote data wins for the
        // same id; local-only records remain visible and can be synced later.
        const byId = new Map();
        localProjects.forEach(project => byId.set(String(project.id), project));
        remoteProjects.forEach(project => byId.set(String(project.id), project));
        projects = Array.from(byId.values());

        // Put the newest project first on every fresh visit (new project IDs are timestamps).
        sortProjectsNewestFirst();

        // Keep the local cache in step with the published data.
        safeStorageSet(DB_NAME, JSON.stringify(projects));
        return true;
    } catch (error) {
        console.error(error);
        projects = [];
        showFatalError('The project data could not be loaded. Check data.json or try again.');
        return false;
    }
}

// 1. Theme logic — existing theme preference is preserved.
function initTheme() {
    const saved = safeStorageGet(THEME_KEY, null);
    const systemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const next = saved || (systemDark ? 'dark-theme' : 'light-theme');

    document.body.classList.remove('light-theme', 'dark-theme');
    document.body.classList.add(next);
    themeBtn.setAttribute('aria-pressed', next === 'dark-theme');
    themeBtn.title = next === 'dark-theme' ? 'Switch to light theme' : 'Switch to dark theme';
    document.documentElement.style.colorScheme = next === 'dark-theme' ? 'dark' : 'light';
}

themeBtn.addEventListener('click', () => {
    const isDark = document.body.classList.contains('dark-theme');
    const next = isDark ? 'light-theme' : 'dark-theme';

    document.body.classList.remove('light-theme', 'dark-theme');
    document.body.classList.add(next);
    themeBtn.setAttribute('aria-pressed', next === 'dark-theme');
    themeBtn.title = next === 'dark-theme' ? 'Switch to light theme' : 'Switch to dark theme';
    document.documentElement.style.colorScheme = next === 'dark-theme' ? 'dark' : 'light';
    safeStorageSet(THEME_KEY, next);
});

// 2. Rendering
function render() {
    try {
        errorState.hidden = true;

        const filter = 'all';
        const query = (searchInput.value || '').trim().toLowerCase();
        grid.style.setProperty('--tile-columns', tileCount);

        grid.innerHTML = '';

        const filtered = projects.filter(p => {
            const title = String(p.title || '').toLowerCase();
            const description = String(p.desc || '').toLowerCase();
            const matchesSearch = !query || title.includes(query) || description.includes(query);
            return matchesSearch;
        });

        updateStats();
        updateResultStatus(filtered.length, query, filter);

        if (!filtered.length) {
            emptyState.hidden = false;
            return;
        }

        emptyState.hidden = true;

        const fragment = document.createDocumentFragment();

        filtered.forEach((p, index) => {
            const card = document.createElement('article');
            card.className = 'card reveal';
            card.style.setProperty('--delay', `${Math.min(index * 60, 420)}ms`);
            card.tabIndex = 0;
            card.setAttribute('role', 'button');
            card.setAttribute('aria-label', `Open ${p.title || 'project'} details`);

            const imgFrame = document.createElement('div');
            imgFrame.className = 'img-frame';

            const image = document.createElement('img');
            image.src = p.img || PLACEHOLDER_SVG;
            image.alt = `${p.title || 'Project'} preview`;
            image.className = 'card-img';
            image.loading = 'lazy';
            image.decoding = 'async';
            image.addEventListener('error', () => {
                if (image.src !== PLACEHOLDER_SVG) {
                    image.src = PLACEHOLDER_SVG;
                    showToast(`Preview unavailable for “${p.title || 'project'}”.`, 'error');
                }
            }, { once: true });

            const imageOverlay = document.createElement('div');
            imageOverlay.className = 'image-overlay';
            imageOverlay.innerHTML = '<span>View project <b>↗</b></span>';

            imgFrame.append(image, imageOverlay);

            const info = document.createElement('div');
            info.className = 'card-info';

            const topLine = document.createElement('div');
            topLine.className = 'card-topline';

            const badge = document.createElement('span');
            badge.className = 'badge';
            badge.textContent = p.category || 'Project';

            const arrow = document.createElement('span');
            arrow.className = 'card-arrow';
            arrow.textContent = '↗';
            arrow.setAttribute('aria-hidden', 'true');

            topLine.append(badge, arrow);

            const title = document.createElement('h3');
            title.textContent = p.title || 'Untitled project';

            const desc = document.createElement('p');
            desc.className = 'card-desc';
            desc.textContent = p.desc || 'No description provided.';

            const actions = document.createElement('div');
            actions.className = 'card-actions';
            actions.hidden = !manageMode;

            const editBtn = document.createElement('button');
            editBtn.className = 'btn-ghost btn-small';
            editBtn.type = 'button';
            editBtn.textContent = 'Edit';
            editBtn.addEventListener('click', event => {
                event.stopPropagation();
                editProj(p.id);
            });

            const deleteBtn = document.createElement('button');
            deleteBtn.className = 'btn-delete';
            deleteBtn.type = 'button';
            deleteBtn.textContent = 'Delete';
            deleteBtn.addEventListener('click', event => {
                event.stopPropagation();
                deleteProj(p.id);
            });

            actions.append(editBtn, deleteBtn);
            info.append(topLine, title, desc, actions);
            card.append(imgFrame, info);

            card.addEventListener('click', () => openDetail(p.id));
            card.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openDetail(p.id);
                }
            });

            fragment.appendChild(card);
        });

        grid.appendChild(fragment);
    } catch (error) {
        console.error(error);
        showFatalError('The project list could not be rendered. Please try again.');
    }
}

function updateStats() {
    document.getElementById('project-count').textContent = projects.length;
    document.getElementById('category-count').textContent = new Set(projects.map(p => p.category).filter(Boolean)).size;
}

function updateResultStatus(count, query, filter) {
    const status = document.getElementById('results-status');
    if (!query && filter === 'all') {
        status.textContent = `${count} ${count === 1 ? 'project' : 'projects'} in the archive`;
        return;
    }

    const bits = [`${count} result${count === 1 ? '' : 's'}`];
    if (filter !== 'all') bits.push(filter);
    if (query) bits.push(`matching “${query}”`);
    status.textContent = bits.join(' · ');
}

// 3. Navigation / detail view
function openDetail(id) {
    const p = projects.find(x => x.id === id);
    if (!p) {
        showToast('That project could not be found.', 'error');
        return;
    }

    lastFocusedElement = document.activeElement;

    const detailImg = document.getElementById('detail-img');
    detailImg.src = p.img || PLACEHOLDER_SVG;
    detailImg.alt = `${p.title || 'Project'} preview`;
    detailImg.onerror = () => {
        detailImg.src = PLACEHOLDER_SVG;
    };

    document.getElementById('detail-title').textContent = p.title || 'Untitled project';
    document.getElementById('detail-tag').textContent = p.category || 'Project';
    document.getElementById('detail-desc').textContent = p.desc || 'No description provided.';

    const link = document.getElementById('detail-link');
    link.href = p.link || '#';
    link.setAttribute('aria-disabled', p.link ? 'false' : 'true');

    detailOverlay.classList.add('active');
    detailOverlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('no-scroll');

    requestAnimationFrame(() => document.querySelector('.close-detail')?.focus());
}

function closeDetail() {
    detailOverlay.classList.remove('active');
    detailOverlay.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('no-scroll');
    lastFocusedElement?.focus?.();
}

// 4. CRUD logic — data shape and localStorage key remain unchanged.
window.editProj = (id) => {
    if (!manageMode) {
        showToast('Type the management command to enable project controls.', 'error');
        return;
    }

    const p = projects.find(x => x.id === id);
    if (!p) {
        showToast('Project not found.', 'error');
        return;
    }

    document.getElementById('edit-id').value = p.id;
    document.getElementById('proj-title').value = p.title || '';
    document.getElementById('proj-img').value = p.img || '';
    document.getElementById('proj-link').value = p.link || '';
    document.getElementById('proj-desc').value = p.desc || '';
    document.getElementById('proj-category').value = p.category || 'Web';
    document.getElementById('modal-title').textContent = 'Edit project';
    clearFormError();
    openModal();
};

form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFormError();

    const title = document.getElementById('proj-title').value.trim();
    const link = document.getElementById('proj-link').value.trim();

    if (!title || !link) {
        showFormError('Project name and target URL are required.');
        return;
    }

    try {
        const id = document.getElementById('edit-id').value;
        const data = {
            id: id ? parseInt(id, 10) : Date.now(),
            title,
            img: document.getElementById('proj-img').value.trim(),
            link,
            desc: document.getElementById('proj-desc').value.trim(),
            category: document.getElementById('proj-category').value
        };

        if (id) projects = projects.map(p => p.id === parseInt(id, 10) ? data : p);
        else projects.push(data);
        sortProjectsNewestFirst();

        // Save locally immediately so the new project appears without waiting
        // for GitHub Pages to rebuild. GitHub Actions becomes the durable source.
        if (!safeStorageSet(DB_NAME, JSON.stringify(projects))) {
            throw new Error('Local cache write failed.');
        }

        closeModal();
        render();

        const action = id ? 'updated' : 'added';
        showToast(`Project ${action} locally. Opening GitHub sync…`, 'success');
        openGitHubSyncIssue(data, id ? 'update' : 'add');
    } catch (error) {
        console.error(error);
        showFormError('The project could not be saved. Please try again.');
    }
});

function openGitHubSyncIssue(project, operation = 'add') {
    const safeProject = {
        id: Number(project.id),
        title: String(project.title || '').slice(0, 120),
        img: String(project.img || '').slice(0, 500),
        link: String(project.link || '').slice(0, 1000),
        desc: String(project.desc || '').slice(0, 500),
        category: project.category === 'Apps' ? 'Apps' : 'Web'
    };

    const issueTitle = `Project Hub Sync: ${operation} — ${safeProject.title}`;
    const issueBody = [
        SYNC_MARKER,
        '',
        `Operation: ${operation}`,
        '',
        '```json',
        JSON.stringify(safeProject, null, 2),
        '```',
        '',
        `Branch: ${GITHUB_BRANCH}`,
        '',
        '_Generated by Project Hub._'
    ].join('\n');

    const url = new URL(`https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/issues/new`);
    url.searchParams.set('title', issueTitle);
    url.searchParams.set('body', issueBody);
    url.searchParams.set('labels', 'project-sync');

    window.open(url.toString(), '_blank', 'noopener,noreferrer');
}

window.deleteProj = (id) => {
    if (!manageMode) {
        showToast('Type the management command to enable project controls.', 'error');
        return;
    }

    const project = projects.find(p => p.id === id);
    if (!project) return;

    if (confirm(`Permanently remove “${project.title || 'this project'}” from the archive?`)) {
        projects = projects.filter(p => p.id !== id);
        if (safeStorageSet(DB_NAME, JSON.stringify(projects))) {
            render();
            showToast('Project removed locally. Opening GitHub sync…', 'success');
            openGitHubSyncIssue(project, 'delete');
        }
    }
};

// 5. Modal logic
function openModal() {
    modal.classList.add('active');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('no-scroll');
    setTimeout(() => document.getElementById('proj-title').focus(), 50);
}

function closeModal() {
    modal.classList.remove('active');
    modal.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('no-scroll');
    document.getElementById('modal-title').textContent = 'Add a project';
    clearFormError();
}

// Hidden commands are stored as SHA-256 hashes, not as plain-text words.
// Current commands: add-project shortcut and owner-controls toggle.
// Note: client-side hashes are obfuscation, not real authentication.
const ADD_PROJECT_COMMAND_HASH = 'd06dbfa875f1515cf34d6473f6ae19f4a9c8d5c22638d69e59a664b5c81bf7db';
const MANAGE_PROJECTS_COMMAND_HASH = '8953160c684da6e9fa99c515eaf1b40af89bb292026c40371880a451f4379258';
const MAX_COMMAND_LENGTH = 14;
let commandBuffer = '';
let commandTimer = null;

async function sha256(text) {
    if (!window.crypto?.subtle) throw new Error('SHA-256 is unavailable in this browser context.');
    const bytes = new TextEncoder().encode(text);
    const digest = await window.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
        .map(byte => byte.toString(16).padStart(2, '0'))
        .join('');
}

function openAddProjectModal() {
    form.reset();
    document.getElementById('edit-id').value = '';
    document.getElementById('modal-title').textContent = 'Add a project';
    clearFormError();
    openModal();
}

async function checkHiddenCommand(command) {
    try {
        const hash = await sha256(command);
        // Ignore stale async checks if the visitor has continued typing.
        if (commandBuffer !== command) return;

        if (hash === ADD_PROJECT_COMMAND_HASH) {
            commandBuffer = '';
            clearTimeout(commandTimer);
            openAddProjectModal();
        } else if (hash === MANAGE_PROJECTS_COMMAND_HASH) {
            commandBuffer = '';
            clearTimeout(commandTimer);
            manageMode = !manageMode;
            render();
            showToast(manageMode ? 'Project management controls enabled.' : 'Project management controls hidden.', 'success');
        }
    } catch (error) {
        console.warn('Could not verify hidden command.', error);
        showToast('Hidden commands are unavailable in this browser context.', 'error');
    }
}

document.addEventListener('keydown', event => {
    // Do not intercept normal typing inside form fields or editable elements.
    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable;
    if (isTyping || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key.length !== 1) return;

    commandBuffer += event.key.toLowerCase();
    if (commandBuffer.length > MAX_COMMAND_LENGTH) {
        commandBuffer = commandBuffer.slice(-MAX_COMMAND_LENGTH);
    }

    clearTimeout(commandTimer);
    commandTimer = setTimeout(() => { commandBuffer = ''; }, 1800);

    // Only hash inputs of the known command lengths; the words themselves are not stored here.
    if (commandBuffer.length === 10 || commandBuffer.length === 14) {
        void checkHiddenCommand(commandBuffer);
    }
});

document.getElementById('close-modal').addEventListener('click', closeModal);
document.getElementById('modal-close-icon').addEventListener('click', closeModal);

modal.addEventListener('click', event => {
    if (event.target === modal) closeModal();
});

detailOverlay.addEventListener('click', event => {
    if (event.target === detailOverlay) closeDetail();
});

function showFormError(message) {
    const el = document.getElementById('form-error');
    el.textContent = message;
    el.hidden = false;
}

function clearFormError() {
    const el = document.getElementById('form-error');
    el.textContent = '';
    el.hidden = true;
}

// 6. Search and project-card layout controls
searchInput.addEventListener('input', render);

const tileCountValue = document.getElementById('tile-count-value');
const decreaseTileCount = document.getElementById('tile-count-decrease');
const increaseTileCount = document.getElementById('tile-count-increase');

function applyTileCount(value, persist = true) {
    const parsed = Number.parseInt(value, 10);
    // Correct old or invalid saved values automatically; never allow fewer than 2.
    tileCount = Number.isFinite(parsed)
        ? Math.min(MAX_TILE_COUNT, Math.max(MIN_TILE_COUNT, parsed))
        : MIN_TILE_COUNT;

    grid.style.setProperty('--tile-columns', tileCount);
    tileCountValue.textContent = String(tileCount);
    decreaseTileCount.disabled = tileCount <= MIN_TILE_COUNT;
    increaseTileCount.disabled = tileCount >= MAX_TILE_COUNT;

    if (persist) safeStorageSet(TILE_COUNT_KEY, String(tileCount));
}

decreaseTileCount.addEventListener('click', () => applyTileCount(tileCount - 1));
increaseTileCount.addEventListener('click', () => applyTileCount(tileCount + 1));

document.getElementById('clear-search').addEventListener('click', () => {
    searchInput.value = '';
    render();
    searchInput.focus();
});

document.getElementById('retry-render').addEventListener('click', () => {
    errorState.hidden = true;
    loadProjects();
    render();
});

document.addEventListener('keydown', event => {
    if (event.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        event.preventDefault();
        searchInput.focus();
    }

    if (event.key === 'Escape') {
        if (modal.classList.contains('active')) closeModal();
        else if (detailOverlay.classList.contains('active')) closeDetail();
        closeMobileMenu();
    }
});

// 7. Mobile menu
const mobileMenuToggle = document.getElementById('mobile-menu-toggle');
const mobileMenu = document.getElementById('mobile-menu');

function closeMobileMenu() {
    mobileMenu.classList.remove('active');
    mobileMenu.setAttribute('aria-hidden', 'true');
    mobileMenuToggle.setAttribute('aria-expanded', 'false');
    mobileMenuToggle.setAttribute('aria-label', 'Open menu');
}

mobileMenuToggle.addEventListener('click', () => {
    const open = mobileMenu.classList.toggle('active');
    mobileMenu.setAttribute('aria-hidden', String(!open));
    mobileMenuToggle.setAttribute('aria-expanded', String(open));
    mobileMenuToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
});

mobileMenu.querySelectorAll('a').forEach(link => link.addEventListener('click', closeMobileMenu));

// 8. Toasts / errors
function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;
    toast.innerHTML = `<span class="toast-icon">${type === 'error' ? '!' : '✓'}</span><span></span>`;
    toast.querySelector('span:last-child').textContent = message;
    toastRegion.appendChild(toast);

    requestAnimationFrame(() => toast.classList.add('show'));
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    }, 3600);
}

function showFatalError(message) {
    errorMessage.textContent = message;
    errorState.hidden = false;
}

// 9. Back-to-top control
const backToTopButton = document.getElementById('back-to-top');

function updateBackToTopVisibility() {
    backToTopButton.classList.toggle('is-visible', window.scrollY > 420);
}

window.addEventListener('scroll', updateBackToTopVisibility, { passive: true });
backToTopButton.addEventListener('click', () => {
    window.scrollTo({
        top: 0,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    });
});
updateBackToTopVisibility();

// 10. Footer date
function initFooterMeta() {
    document.getElementById('current-year').textContent = new Date().getFullYear();

    const parsed = new Date(document.lastModified);
    if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() > 2000) {
        document.getElementById('last-updated').textContent = parsed.toLocaleDateString(undefined, {
            day: '2-digit',
            month: 'short',
            year: 'numeric'
        });
    } else {
        document.getElementById('last-updated').textContent = LAST_UPDATED_FALLBACK;
    }
}

// 11. Init
(function init() {
    initTheme();
    initFooterMeta();
    applyTileCount(safeStorageGet(TILE_COUNT_KEY, MIN_TILE_COUNT), true);

    setTimeout(async () => {
        await loadProjects();
        render();
        loadingScreen.classList.add('loaded');
        setTimeout(() => loadingScreen.remove(), 500);
    }, 220);
})();
