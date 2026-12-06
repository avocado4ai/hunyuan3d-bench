const API_BASE = '/api';

// DOM Elements
const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');
const dropEmpty = document.getElementById('dropEmpty');
const dropPreview = document.getElementById('dropPreview');
const previewGrid = document.getElementById('previewGrid');
const clearFilesBtn = document.getElementById('clearFiles');
const fileCountEl = document.getElementById('fileCount');
const submitBtn = document.getElementById('submitBtn');
const gallery = document.getElementById('gallery');
const emptyState = document.getElementById('emptyState');
const galleryItemTemplate = document.getElementById('galleryItemTemplate');
const advancedParams = document.getElementById('advancedParams');
const modeRadios = document.querySelectorAll('input[name="mode"]');
const toastContainer = document.getElementById('toastContainer');
const themeToggle = document.getElementById('themeToggle');
const refreshGallery = document.getElementById('refreshGallery');
const scrollToUpload = document.getElementById('scrollToUpload');
const viewBtns = document.querySelectorAll('.view-btn');
const randomSeedBtn = document.getElementById('randomSeed');
const fullscreenDialog = document.getElementById('fullscreenDialog');
const fullscreenViewer = document.querySelector('.fullscreen-viewer');
const closeFullscreenBtn = document.querySelector('.close-btn');

// Range inputs and their output displays
const rangeInputs = {
  paramSteps: document.getElementById('paramSteps'),
  paramGuidance: document.getElementById('paramGuidance'),
  paramOctree: document.getElementById('paramOctree'),
  paramViewSize: document.getElementById('paramViewSize'),
  paramTextureSize: document.getElementById('paramTextureSize'),
};

let selectedFiles = [];
const activePolls = new Map();
let currentView = 'grid';
const jobStartTimes = new Map();

// Theme handling
function initTheme() {
  const saved = localStorage.getItem('theme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved);
  updateThemeIcons(saved);
}
function updateThemeIcons(theme) {
  const darkIcon = themeToggle.querySelector('.theme-icon-dark');
  const lightIcon = themeToggle.querySelector('.theme-icon-light');
  if (darkIcon && lightIcon) {
    darkIcon.style.display = theme === 'dark' ? 'block' : 'none';
    lightIcon.style.display = theme === 'light' ? 'block' : 'none';
  }
}
themeToggle.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('theme', next);
  updateThemeIcons(next);
});
initTheme();

// Toast notifications
function showToast(message, type = 'info', duration = 4000) {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  const icons = {
    success: '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    error: '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
    info: '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
    warning: '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  };
  toast.innerHTML = `
    <div class="toast-content">
      ${icons[type] || icons.info}
      <span class="toast-message">${message}</span>
    </div>
    <button class="toast-close" aria-label="סגור">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
    </button>
  `;
  toast.querySelector('.toast-close').addEventListener('click', () => removeToast(toast));
  toastContainer.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => removeToast(toast), duration);
}
function removeToast(toast) {
  toast.classList.add('removing');
  setTimeout(() => toast.remove(), 200);
}

// Drag & drop
['dragenter', 'dragover'].forEach(evt => {
  dropZone.addEventListener(evt, e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
});
['dragleave', 'drop'].forEach(evt => {
  dropZone.addEventListener(evt, e => { e.preventDefault(); dropZone.classList.remove('drag-over'); });
});
dropZone.addEventListener('drop', e => {
  const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('image/'));
  addFiles(files);
});
dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
});
fileInput.addEventListener('change', e => addFiles(Array.from(e.target.files)));
fileInput.addEventListener('click', e => e.stopPropagation());
clearFilesBtn.addEventListener('click', () => {
  selectedFiles = [];
  renderPreviews();
  updateSubmitState();
});

function addFiles(files) {
  let added = 0;
  for (const file of files) {
    if (selectedFiles.some(f => f.name === file.name && f.size === file.size)) continue;
    if (file.size > 50 * 1024 * 1024) {
      showToast(`קובץ גדול מדי: ${file.name} (מקסימום 50MB)`, 'error');
      continue;
    }
    if (!file.type.startsWith('image/')) {
      showToast(`לא תמונה: ${file.name}`, 'warning');
      continue;
    }
    selectedFiles.push(file);
    added++;
  }
  if (added > 0) {
    renderPreviews();
    updateSubmitState();
  }
}

function renderPreviews() {
  if (selectedFiles.length === 0) {
    dropEmpty.hidden = false;
    dropPreview.hidden = true;
    dropZone.classList.remove('has-files');
    return;
  }
  dropEmpty.hidden = true;
  dropPreview.hidden = false;
  dropZone.classList.add('has-files');

  previewGrid.innerHTML = '';
  for (let i = 0; i < selectedFiles.length; i++) {
    const file = selectedFiles[i];
    const item = document.createElement('div');
    item.className = 'preview-thumb';
    item.setAttribute('role', 'listitem');
    const url = URL.createObjectURL(file);
    item.innerHTML = `
      <img src="${url}" alt="${file.name}" loading="lazy">
      <button class="remove" aria-label="הסר ${file.name}" data-index="${i}">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    `;
    previewGrid.appendChild(item);
  }
  previewGrid.querySelectorAll('.remove').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      selectedFiles.splice(+btn.dataset.index, 1);
      renderPreviews();
      updateSubmitState();
    });
  });
  fileCountEl.textContent = `${selectedFiles.length} ${selectedFiles.length === 1 ? 'קובץ' : 'קבצים'}`;
}

function updateSubmitState() {
  submitBtn.disabled = selectedFiles.length === 0;
}

// Mode change toggles PBR-only params
modeRadios.forEach(r => r.addEventListener('change', () => {
  advancedParams.classList.toggle('pbr-mode', r.value === 'full_pbr' && r.checked);
}));

// Range input value display updates
Object.entries(rangeInputs).forEach(([id, input]) => {
  const output = input.nextElementSibling;
  if (output && output.tagName === 'OUTPUT') {
    input.addEventListener('input', () => { output.value = input.value; });
  }
});

// Random seed button
randomSeedBtn.addEventListener('click', () => {
  const seedInput = document.getElementById('paramSeed');
  seedInput.value = Math.floor(Math.random() * 2147483647);
  showToast('Seed אקראי נוצר', 'info', 1500);
});

// Submit
submitBtn.addEventListener('click', async () => {
  if (selectedFiles.length === 0) return;

  const formData = new FormData();
  selectedFiles.forEach(f => formData.append('files', f));
  formData.append('mode', document.querySelector('input[name="mode"]:checked').value);

  const getVal = id => {
    const el = document.getElementById(id);
    if (!el) return null;
    const v = el.value;
    if (!v && v !== 0) return null;
    return id.includes('Guidance') ? parseFloat(v) : parseInt(v);
  };
  const seed = getVal('paramSeed');
  const steps = getVal('paramSteps');
  const guidance = getVal('paramGuidance');
  const octree = getVal('paramOctree');
  const viewSize = getVal('paramViewSize');
  const textureSize = getVal('paramTextureSize');
  if (seed !== null) formData.append('seed', seed);
  if (steps !== null) formData.append('steps', steps);
  if (guidance !== null) formData.append('guidance_scale', guidance);
  if (octree !== null) formData.append('octree_resolution', octree);
  if (viewSize !== null) formData.append('view_size', viewSize);
  if (textureSize !== null) formData.append('texture_size', textureSize);

  submitBtn.disabled = true;
  submitBtn.querySelector('.btn-text').hidden = true;
  submitBtn.querySelector('.btn-loader').hidden = false;

  try {
    const res = await fetch(`${API_BASE}/jobs`, { method: 'POST', body: formData });
    if (!res.ok) throw new Error(await res.text());
    const job = await res.json();
    addGalleryItem(job);
    jobStartTimes.set(job.id, Date.now());
    pollJob(job.id);
    showToast('המשימה נשלחה בהצלחה', 'success');
    selectedFiles = [];
    renderPreviews();
    updateSubmitState();
    // Switch to gallery view
    setView('grid');
    gallery.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    showToast('שגיאה: ' + err.message, 'error');
  } finally {
    submitBtn.disabled = false;
    submitBtn.querySelector('.btn-text').hidden = false;
    submitBtn.querySelector('.btn-loader').hidden = true;
  }
});

// Gallery items
function addGalleryItem(job) {
  emptyState.hidden = true;
  gallery.hidden = false;

  const clone = galleryItemTemplate.content.cloneNode(true);
  const item = clone.querySelector('.gallery-item');
  item.dataset.jobId = job.id;

  // Viewer
  const viewer = item.querySelector('model-viewer');
  viewer.src = `${API_BASE}/jobs/${job.id}/file`;

  // Status badge
  const badge = item.querySelector('.status-badge');
  badge.textContent = getStatusLabel(job.status);
  badge.className = 'status-badge ' + job.status;

  // Progress ring (shown for running jobs)
  const progressRing = item.querySelector('.progress-ring');
  if (job.status === 'running' || job.status === 'queued') {
    progressRing.hidden = false;
    updateProgressRing(progressRing, 0);
  } else {
    progressRing.hidden = true;
  }

  // Meta
  item.querySelector('.gallery-mode').textContent = job.mode === 'geometry' ? 'גיאומטריה' : 'PBR מלא';
  item.querySelector('.gallery-mode').classList.toggle('pbr', job.mode === 'full_pbr');
  item.querySelector('.gallery-time').textContent = formatDateTime(job.created_at);

  // Params
  if (job.params) {
    item.querySelector('.gallery-params').textContent = formatParams(job.params);
  }

  // Actions
  const downloadBtn = item.querySelector('.download-btn');
  downloadBtn.href = `${API_BASE}/jobs/${job.id}/file`;
  downloadBtn.download = job.filename;

  // Get file size via HEAD request
  if (job.filename) {
    fetch(`${API_BASE}/jobs/${job.id}/file`, { method: 'HEAD' })
      .then(r => r.headers.get('content-length'))
      .then(size => {
        if (size) downloadBtn.title = `הורד ${job.filename} (${formatBytes(+size)})`;
        else downloadBtn.title = `הורד ${job.filename}`;
      })
      .catch(() => { downloadBtn.title = `הורד ${job.filename}`; });
  }

  downloadBtn.addEventListener('click', () => {
    showToast(`מוריד ${job.filename}`, 'info', 2000);
  });

  item.querySelector('.copy-id-btn').addEventListener('click', () => copyToClipboard(job.id));
  item.querySelector('.delete-btn').addEventListener('click', () => deleteGalleryItem(job.id, item));
  item.querySelector('.fullscreen-btn').addEventListener('click', () => openFullscreen(job.id, job.filename));

  // Click on viewer opens fullscreen
  viewer.addEventListener('click', () => openFullscreen(job.id, job.filename));

  // Animation delay based on current children count
  item.style.animationDelay = `${gallery.children.length * 0.05}s`;
  gallery.prepend(item);
  return item;
}

function updateGalleryItem(job) {
  const item = gallery.querySelector(`[data-job-id="${job.id}"]`);
  if (!item) return addGalleryItem(job);

  const badge = item.querySelector('.status-badge');
  badge.textContent = getStatusLabel(job.status);
  badge.className = 'status-badge ' + job.status;

  // Progress ring
  const progressRing = item.querySelector('.progress-ring');
  if (job.status === 'running' || job.status === 'queued') {
    progressRing.hidden = false;
    // Estimate progress based on time elapsed
    const startTime = jobStartTimes.get(job.id);
    if (startTime) {
      const elapsed = (Date.now() - startTime) / 1000;
      const estimatedTotal = job.mode === 'full_pbr' ? 300 : 60; // seconds
      const progress = Math.min(95, Math.round((elapsed / estimatedTotal) * 100));
      updateProgressRing(progressRing, progress);
    }
  } else {
    progressRing.hidden = true;
  }

  if (job.status === 'completed' && job.filename) {
    const viewer = item.querySelector('model-viewer');
    const downloadBtn = item.querySelector('.download-btn');
    viewer.src = `${API_BASE}/jobs/${job.id}/file`;
    downloadBtn.href = `${API_BASE}/jobs/${job.id}/file`;
    downloadBtn.download = job.filename;
    downloadBtn.hidden = false;

    // Show duration
    const startTime = jobStartTimes.get(job.id);
    if (startTime) {
      const duration = Date.now() - startTime;
      const durationEl = item.querySelector('.gallery-duration');
      durationEl.textContent = formatDuration(duration);
      durationEl.hidden = false;
    }

    fetch(`${API_BASE}/jobs/${job.id}/file`, { method: 'HEAD' })
      .then(r => r.headers.get('content-length'))
      .then(size => {
        if (size) downloadBtn.title = `הורד ${job.filename} (${formatBytes(+size)})`;
      })
      .catch(() => {});
    
    // Clean up
    jobStartTimes.delete(job.id);
    showToast(`הושלם: ${job.filename}`, 'success', 3000);
  } else if (job.status === 'failed') {
    jobStartTimes.delete(job.id);
    showToast(`המשימה נכשלה: ${job.error || 'שגיאה לא ידועה'}`, 'error', 5000);
  }
}

function updateProgressRing(progressRing, percent) {
  const fg = progressRing.querySelector('.progress-fg');
  const text = progressRing.querySelector('.progress-text');
  const circumference = 2 * Math.PI * 20; // r=20
  const offset = circumference - (percent / 100) * circumference;
  fg.style.strokeDashoffset = offset;
  text.textContent = `${percent}%`;
}

async function pollJob(jobId) {
  if (activePolls.has(jobId)) return;
  activePolls.set(jobId, true);

  while (activePolls.get(jobId)) {
    try {
      const res = await fetch(`${API_BASE}/jobs/${jobId}`);
      if (!res.ok) break;
      const job = await res.json();
      updateGalleryItem(job);
      if (job.status === 'completed' || job.status === 'failed') {
        activePolls.delete(jobId);
        break;
      }
    } catch {
      activePolls.delete(jobId);
      break;
    }
    await new Promise(r => setTimeout(r, 2000));
  }
}

async function deleteGalleryItem(jobId, item) {
  if (!confirm('להסיר מהגלריה? הקובץ יישאר על הדיסק.')) return;
  activePolls.delete(jobId);
  jobStartTimes.delete(jobId);
  item.style.animation = 'fadeOut 0.3s forwards';
  setTimeout(() => {
    item.remove();
    if (gallery.children.length === 0) {
      emptyState.hidden = false;
      gallery.hidden = true;
    }
  }, 300);
  showToast('הוסר מהגלריה', 'info');
}

function openFullscreen(jobId, filename) {
  fullscreenViewer.innerHTML = `
    <model-viewer
      src="${API_BASE}/jobs/${jobId}/file"
      alt="${filename}"
      auto-rotate
      camera-controls
      tone-mapping="aces"
      exposure="1"
      environment-image="neutral"
      shadow-intensity="0.3"
      interaction-prompt="auto"
      aria-label="מודל תלת-ממד במסך מלא"
    ></model-viewer>
  `;
  fullscreenDialog.showModal();
  document.body.style.overflow = 'hidden';
}

function closeFullscreen() {
  fullscreenDialog.close();
  fullscreenViewer.innerHTML = '';
  document.body.style.overflow = '';
}

closeFullscreenBtn.addEventListener('click', closeFullscreen);
fullscreenDialog.addEventListener('click', e => {
  if (e.target === fullscreenDialog) closeFullscreen();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && fullscreenDialog.open) closeFullscreen();
});

async function loadGallery() {
  try {
    const res = await fetch(`${API_BASE}/jobs`);
    if (res.ok) {
      const jobs = await res.json();
      if (jobs.length === 0) {
        emptyState.hidden = false;
        gallery.hidden = true;
        return;
      }
      emptyState.hidden = true;
      gallery.hidden = false;
      gallery.innerHTML = '';
      for (const job of jobs) {
        addGalleryItem(job);
        if (job.status === 'queued' || job.status === 'running') {
          jobStartTimes.set(job.id, Date.now()); // approximate
          pollJob(job.id);
        }
      }
    }
  } catch {}
}

function copyToClipboard(text) {
  navigator.clipboard.writeText(text).then(() => {
    showToast('מזהה הועתק', 'success', 1500);
  });
}

// View toggle
function setView(view) {
  currentView = view;
  gallery.classList.toggle('list-view', view === 'list');
  viewBtns.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === view);
    btn.setAttribute('aria-pressed', btn.dataset.view === view);
  });
  localStorage.setItem('galleryView', view);
}
viewBtns.forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.view)));
// Restore saved view
const savedView = localStorage.getItem('galleryView') || 'grid';
setView(savedView);

refreshGallery.addEventListener('click', loadGallery);
scrollToUpload.addEventListener('click', () => {
  document.querySelector('.hero-section').scrollIntoView({ behavior: 'smooth' });
});

// Keyboard shortcuts
document.addEventListener('keydown', e => {
  if (e.target.matches('input, textarea, [contenteditable]')) return;
  if (e.key === 'u' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    fileInput.click();
  }
  if (e.key === 'r' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    loadGallery();
  }
  if (e.key === 'g' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    gallery.scrollIntoView({ behavior: 'smooth' });
  }
});

function getStatusLabel(status) {
  const labels = {
    queued: 'ממתין',
    running: 'רץ',
    completed: 'הושלם',
    failed: 'שגיאה'
  };
  return labels[status] || status;
}

function formatDateTime(ts) {
  const d = new Date(ts * 1000);
  return d.toLocaleString('he-IL', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
}

function formatDuration(ms) {
  if (ms < 1000) return `${ms}ms`;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}ש׳`;
  const m = Math.floor(s / 60);
  return `${m}ד׳ ${s % 60}ש׳`;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  const k = 1024;
  const sizes = ['KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i - 1]}`;
}

function formatParams(params) {
  const parts = [];
  if (params.seed) parts.push(`Seed: ${params.seed}`);
  if (params.steps) parts.push(`Steps: ${params.steps}`);
  if (params.guidance_scale) parts.push(`Guidance: ${params.guidance_scale}`);
  if (params.octree_resolution) parts.push(`Octree: ${params.octree_resolution}`);
  if (params.view_size) parts.push(`View: ${params.view_size}`);
  if (params.texture_size) parts.push(`Texture: ${params.texture_size}`);
  return parts.join(' · ') || 'ברירת מחדל';
}

// Init
loadGallery();

// Clean up object URLs on unload
window.addEventListener('beforeunload', () => {
  previewGrid.querySelectorAll('img').forEach(img => URL.revokeObjectURL(img.src));
});