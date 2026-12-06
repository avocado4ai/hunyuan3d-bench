const API_BASE = '/api';

const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');
const previews = document.getElementById('previews');
const submitBtn = document.getElementById('submitBtn');
const jobsGrid = document.getElementById('jobsGrid');
const jobCardTemplate = document.getElementById('jobCardTemplate');
const advancedParams = document.getElementById('advancedParams');
const modeRadios = document.querySelectorAll('input[name="mode"]');
const toastContainer = document.getElementById('toastContainer');
const themeToggle = document.getElementById('themeToggle');

let selectedFiles = [];
const activePolls = new Map();

// Theme handling
function initTheme() {
  const saved = localStorage.getItem('theme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved);
  themeToggle.textContent = saved === 'dark' ? '☀️' : '🌙';
}
themeToggle.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('theme', next);
  themeToggle.textContent = next === 'dark' ? '☀️' : '🌙';
});
initTheme();

// Toast notifications
function showToast(message, type = 'info', duration = 4000) {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `
    <span>${message}</span>
    <button class="toast-close" aria-label="סגור">×</button>
  `;
  toast.querySelector('.toast-close').addEventListener('click', () => toast.remove());
  toastContainer.appendChild(toast);
  setTimeout(() => toast.classList.add('show'), 10);
  setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 300); }, duration);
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
fileInput.addEventListener('change', e => addFiles(Array.from(e.target.files)));
fileInput.addEventListener('click', e => e.stopPropagation());

function addFiles(files) {
  for (const file of files) {
    if (selectedFiles.some(f => f.name === file.name && f.size === file.size)) continue;
    if (file.size > 50 * 1024 * 1024) {
      showToast(`קובץ גדול מדי: ${file.name} (מקסימום 50MB)`, 'error');
      continue;
    }
    selectedFiles.push(file);
  }
  renderPreviews();
  submitBtn.disabled = selectedFiles.length === 0;
}

function renderPreviews() {
  previews.innerHTML = '';
  for (let i = 0; i < selectedFiles.length; i++) {
    const file = selectedFiles[i];
    const item = document.createElement('div');
    item.className = 'preview-item';
    const url = URL.createObjectURL(file);
    item.innerHTML = `
      <img src="${url}" alt="${file.name}" loading="lazy">
      <div class="preview-info">
        <span class="preview-name" title="${file.name}">${file.name}</span>
        <span class="preview-size">${formatBytes(file.size)}</span>
      </div>
      <button class="remove" aria-label="הסר" data-index="${i}">×</button>
    `;
    previews.appendChild(item);
  }
  previews.querySelectorAll('.remove').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      selectedFiles.splice(+btn.dataset.index, 1);
      renderPreviews();
    });
  });
}

// Mode change toggles PBR-only params
modeRadios.forEach(r => r.addEventListener('change', () => {
  advancedParams.classList.toggle('pbr-mode', r.value === 'full_pbr' && r.checked);
}));

// Submit
submitBtn.addEventListener('click', async () => {
  if (selectedFiles.length === 0) return;

  const formData = new FormData();
  selectedFiles.forEach(f => formData.append('files', f));
  formData.append('mode', document.querySelector('input[name="mode"]:checked').value);

  const getVal = id => {
    const v = document.getElementById(id).value;
    return v ? (id.includes('Guidance') ? parseFloat(v) : parseInt(v)) : null;
  };
  formData.append('seed', getVal('paramSeed') ?? '');
  formData.append('steps', getVal('paramSteps') ?? '');
  formData.append('guidance_scale', getVal('paramGuidance') ?? '');
  formData.append('octree_resolution', getVal('paramOctree') ?? '');
  formData.append('view_size', getVal('paramViewSize') ?? '');
  formData.append('texture_size', getVal('paramTextureSize') ?? '');

  submitBtn.disabled = true;
  submitBtn.innerHTML = '<span class="spinner-sm"></span> שולח...';

  try {
    const res = await fetch(`${API_BASE}/jobs`, { method: 'POST', body: formData });
    if (!res.ok) throw new Error(await res.text());
    const job = await res.json();
    addJobCard(job);
    pollJob(job.id);
    showToast('המשימה נשלחה בהצלחה', 'success');
    selectedFiles = [];
    renderPreviews();
  } catch (err) {
    showToast('שגיאה: ' + err.message, 'error');
  } finally {
    submitBtn.disabled = false;
    submitBtn.innerHTML = 'שלח לעיבוד';
  }
});

// Job cards
function addJobCard(job) {
  const clone = jobCardTemplate.content.cloneNode(true);
  const card = clone.querySelector('.job-card');
  card.dataset.jobId = job.id;

  // Header
  card.querySelector('.job-id').textContent = job.id;
  const badge = card.querySelector('.job-badge');
  badge.textContent = getStatusLabel(job.status);
  badge.className = 'job-badge ' + job.status;

  // Meta
  card.querySelector('.job-mode').textContent = job.mode === 'geometry' ? 'גיאומטריה' : 'PBR מלא';
  card.querySelector('.job-time').textContent = formatDateTime(job.created_at);
  card.querySelector('.job-duration').textContent = job.updated_at && job.status === 'completed'
    ? formatDuration(job.updated_at - job.created_at)
    : '—';

  // Params summary
  if (job.params) {
    const paramsEl = card.querySelector('.job-params');
    paramsEl.innerHTML = formatParams(job.params);
  }

  // Progress / Error / Result
  const progress = card.querySelector('.job-progress');
  const errorDiv = card.querySelector('.job-error');
  const resultDiv = card.querySelector('.job-result');

  progress.hidden = job.status !== 'queued' && job.status !== 'running';
  errorDiv.hidden = job.status !== 'failed';
  resultDiv.hidden = job.status !== 'completed';

  if (job.status === 'failed') {
    errorDiv.innerHTML = `
      <span>${escapeHtml(job.error || 'שגיאה לא ידועה')}</span>
      <button class="btn secondary retry-btn" data-job-id="${job.id}">נסה שוב</button>
    `;
    errorDiv.querySelector('.retry-btn').addEventListener('click', retryJob);
  }

  if (job.status === 'completed' && job.filename) {
    setupResult(card, job);
  }

  if (job.status === 'running') {
    progress.querySelector('.progress-text').textContent = 'ממתין בתור...';
  }

  // Event listeners
  card.querySelector('.copy-id').addEventListener('click', () => copyToClipboard(job.id));
  card.querySelector('.delete-job').addEventListener('click', () => deleteJob(job.id, card));

  jobsGrid.prepend(card);
  return card;
}

function setupResult(card, job) {
  const viewer = card.querySelector('model-viewer');
  const downloadLink = card.querySelector('.download-btn');
  const fileInfo = card.querySelector('.file-info');

  viewer.src = `${API_BASE}/jobs/${job.id}/file`;
  downloadLink.href = `${API_BASE}/jobs/${job.id}/file`;
  downloadLink.download = job.filename;

  // Get file size via HEAD request
  fetch(`${API_BASE}/jobs/${job.id}/file`, { method: 'HEAD' })
    .then(r => r.headers.get('content-length'))
    .then(size => {
      if (size) fileInfo.textContent = `${job.filename} · ${formatBytes(+size)}`;
    })
    .catch(() => { fileInfo.textContent = job.filename; });

  // Download click tracking
  downloadLink.addEventListener('click', () => {
    showToast(`מוריד ${job.filename}`, 'info', 2000);
  });
}

function updateJobCard(job) {
  const card = jobsGrid.querySelector(`[data-job-id="${job.id}"]`);
  if (!card) return addJobCard(job);

  const badge = card.querySelector('.job-badge');
  badge.textContent = getStatusLabel(job.status);
  badge.className = 'job-badge ' + job.status;

  card.querySelector('.job-duration').textContent = job.updated_at && job.status === 'completed'
    ? formatDuration(job.updated_at - job.created_at)
    : '—';

  const progress = card.querySelector('.job-progress');
  const errorDiv = card.querySelector('.job-error');
  const resultDiv = card.querySelector('.job-result');

  progress.hidden = job.status !== 'queued' && job.status !== 'running';
  errorDiv.hidden = job.status !== 'failed';
  resultDiv.hidden = job.status !== 'completed';

  if (job.status === 'failed') {
    errorDiv.innerHTML = `
      <span>${escapeHtml(job.error || 'שגיאה לא ידועה')}</span>
      <button class="btn secondary retry-btn" data-job-id="${job.id}">נסה שוב</button>
    `;
    errorDiv.querySelector('.retry-btn').addEventListener('click', retryJob);
  }

  if (job.status === 'completed' && job.filename) {
    setupResult(card, job);
  }

  if (job.status === 'running') {
    progress.querySelector('.progress-text').textContent = 'רץ...';
  }
}

async function pollJob(jobId) {
  if (activePolls.has(jobId)) return;
  activePolls.set(jobId, true);

  while (activePolls.get(jobId)) {
    try {
      const res = await fetch(`${API_BASE}/jobs/${jobId}`);
      if (!res.ok) break;
      const job = await res.json();
      updateJobCard(job);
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

async function retryJob(e) {
  const jobId = e.currentTarget.dataset.jobId;
  const card = jobsGrid.querySelector(`[data-job-id="${jobId}"]`);
  if (!card) return;

  // Get original params from the card
  const paramsText = card.querySelector('.job-params').textContent;
  // For simplicity, re-fetch the job
  try {
    const res = await fetch(`${API_BASE}/jobs/${jobId}`);
    const job = await res.json();
    if (!job.params) return;

    // Re-submit with same params (using a dummy file - user needs to re-upload)
    showToast('בחר תמונה מחדש למשימה חוזרת', 'info');
    // Scroll to upload area
    document.querySelector('.upload-section').scrollIntoView({ behavior: 'smooth' });
    // Pre-fill mode
    document.querySelector(`input[name="mode"][value="${job.mode}"]`).checked = true;
    advancedParams.classList.toggle('pbr-mode', job.mode === 'full_pbr');
    // Fill params
    Object.entries(job.params).forEach(([k, v]) => {
      if (v !== null) {
        const el = document.getElementById(`param${k.charAt(0).toUpperCase() + k.slice(1)}`);
        if (el) el.value = v;
      }
    });
  } catch {}
}

async function deleteJob(jobId, card) {
  if (!confirm('למחוק משימה זו? הקובץ לא יימחק מהדיסק.')) return;
  // Just remove from UI (no backend delete endpoint yet)
  activePolls.delete(jobId);
  card.style.animation = 'fadeOut 0.3s forwards';
  setTimeout(() => card.remove(), 300);
  showToast('המשימה הוסרה מהרשימה', 'info');
}

async function loadJobs() {
  try {
    const res = await fetch(`${API_BASE}/jobs`);
    if (res.ok) {
      const jobs = await res.json();
      if (jobs.length === 0) {
        jobsGrid.innerHTML = '<div class="empty-state">אין משימות עדיין — העלה תמונה כדי להתחיל</div>';
        return;
      }
      jobsGrid.innerHTML = '';
      for (const job of jobs) {
        addJobCard(job);
        if (job.status === 'queued' || job.status === 'running') {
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

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Keyboard shortcuts
document.addEventListener('keydown', e => {
  if (e.target.matches('input, textarea')) return;
  if (e.key === 'u' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    fileInput.click();
  }
  if (e.key === 'r' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    loadJobs();
  }
});

// Init
loadJobs();

// Clean up object URLs on unload
window.addEventListener('beforeunload', () => {
  previews.querySelectorAll('img').forEach(img => URL.revokeObjectURL(img.src));
});