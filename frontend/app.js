const API_BASE = '/api';

const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');
const previews = document.getElementById('previews');
const submitBtn = document.getElementById('submitBtn');
const jobsGrid = document.getElementById('jobsGrid');
const jobCardTemplate = document.getElementById('jobCardTemplate');
const advancedParams = document.getElementById('advancedParams');
const modeRadios = document.querySelectorAll('input[name="mode"]');

let selectedFiles = [];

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
fileInput.addEventListener('click', e => e.stopPropagation()); // prevent double trigger

function addFiles(files) {
  for (const file of files) {
    if (selectedFiles.some(f => f.name === file.name && f.size === file.size)) continue;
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
      <img src="${url}" alt="${file.name}">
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
  submitBtn.textContent = 'שולח...';

  try {
    const res = await fetch(`${API_BASE}/jobs`, { method: 'POST', body: formData });
    if (!res.ok) throw new Error(await res.text());
    const job = await res.json();
    addJobCard(job);
    pollJob(job.id);
  } catch (err) {
    alert('שגיאה: ' + err.message);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'שלח לעיבוד';
  }
});

// Job cards
function addJobCard(job) {
  const clone = jobCardTemplate.content.cloneNode(true);
  const card = clone.querySelector('.job-card');
  card.dataset.jobId = job.id;
  card.querySelector('.job-id').textContent = job.id;
  const badge = card.querySelector('.job-badge');
  badge.textContent = job.status;
  badge.className = 'job-badge ' + job.status;
  card.querySelector('.job-mode').textContent = job.mode === 'geometry' ? 'גיאומטריה' : 'PBR מלא';
  card.querySelector('.job-time').textContent = formatTime(job.created_at);
  jobsGrid.prepend(card);
  return card;
}

function updateJobCard(job) {
  const card = jobsGrid.querySelector(`[data-job-id="${job.id}"]`);
  if (!card) return addJobCard(job);

  const badge = card.querySelector('.job-badge');
  badge.textContent = job.status;
  badge.className = 'job-badge ' + job.status;

  const progress = card.querySelector('.job-progress');
  const errorDiv = card.querySelector('.job-error');
  const resultDiv = card.querySelector('.job-result');

  progress.hidden = job.status !== 'queued' && job.status !== 'running';
  errorDiv.hidden = job.status !== 'failed';
  resultDiv.hidden = job.status !== 'completed';

  if (job.status === 'failed') {
    errorDiv.textContent = job.error || 'שגיאה לא ידועה';
  }

  if (job.status === 'completed' && job.filename) {
    const viewer = card.querySelector('model-viewer');
    const downloadLink = card.querySelector('.result-actions a');
    viewer.src = `${API_BASE}/jobs/${job.id}/file`;
    downloadLink.href = `${API_BASE}/jobs/${job.id}/file`;
    downloadLink.download = job.filename;
  }

  if (job.status === 'running') {
    progress.querySelector('.progress-text').textContent = 'רץ...';
  }
}

async function pollJob(jobId) {
  while (true) {
    try {
      const res = await fetch(`${API_BASE}/jobs/${jobId}`);
      if (!res.ok) break;
      const job = await res.json();
      updateJobCard(job);
      if (job.status === 'completed' || job.status === 'failed') break;
    } catch {
      break;
    }
    await new Promise(r => setTimeout(r, 2000));
  }
}

// Load existing jobs on startup
async function loadJobs() {
  try {
    const res = await fetch(`${API_BASE}/jobs`);
    if (res.ok) {
      const jobs = await res.json();
      for (const job of jobs) {
        addJobCard(job);
        if (job.status === 'queued' || job.status === 'running') {
          pollJob(job.id);
        }
      }
    }
  } catch {}
}

function formatTime(ts) {
  const d = new Date(ts * 1000);
  return d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// Init
loadJobs();

// Clean up object URLs on unload
window.addEventListener('beforeunload', () => {
  previews.querySelectorAll('img').forEach(img => URL.revokeObjectURL(img.src));
});