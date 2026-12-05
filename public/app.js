const $ = selector => document.querySelector(selector);
let stories = [];
let storyFilter = 'all';
let isSetup = false;
let isSuperAdmin = false;
let currentUser = null;
let appConfig = null;
let inboxCounts = { all: 0, review: 0, draft: 0, approved: 0 };
let readyToPublishCount = 0;
const selectedStoryIds = new Set();
const selectedStoryRecords = new Map();
let storyPage = 1;
let storyTotal = 0;
const storyPageSize = 100;
const iconPaths = {
  'check-square': '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m9 12 2 2 4-4"/>',
  'check-circle': '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  'clock': '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>',
  'globe': '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  'layout-dashboard': '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  'lock-keyhole': '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/><circle cx="12" cy="16" r="1"/><path d="M12 17v2"/>',
  'lock-keyhole-open': '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/><circle cx="12" cy="16" r="1"/><path d="M12 17v2"/>',
  'newspaper': '<path d="M4 22h14a2 2 0 0 0 2-2V7H6a2 2 0 0 0-2 2v13Z"/><path d="M18 7V4a2 2 0 0 0-2-2H8"/><path d="M8 11h8M8 15h6"/>',
  'pencil': '<path d="M17 3a2.85 2.85 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>',
  'plus': '<path d="M12 5v14M5 12h14"/>',
  'refresh-cw': '<path d="M20 7v5h-5"/><path d="M4 17v-5h5"/><path d="M5.64 9A7 7 0 0 1 18 7l2 5M4 12l2 5a7 7 0 0 0 12.36-2"/>',
  'send': '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  'settings': '<circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.7 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.7-1l-1.7.7-1.4-2.4 1.4-1.1a8 8 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.7-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.7 1l1.7-.7 1.4 2.4-1.4 1.1a8 8 0 0 1 0 2Z"/>',
  'shield-check': '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11"/><path d="m9 12 2 2 4-4"/>',
  'trash-2': '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/>',
  'x-circle': '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>'
};

function icon(name, size = 16) {
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name] || iconPaths['check-circle']}</svg>`;
}

const toUiStatus = status => ({
  PENDING_REVIEW: 'review', NEEDS_VERIFICATION: 'review', NEW: 'draft', VERIFIED: 'verified',
  APPROVED: 'approved', PUBLISHED: 'published', REJECTED: 'rejected'
}[status] || 'draft');

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('show');
  setTimeout(() => element.classList.remove('show'), 2800);
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

function safeExternalUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.toString() : '';
  } catch { return ''; }
}

function safeImageUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      hostname === 'localhost' || hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') || hostname.endsWith('.internal') ||
      hostname.includes(':') || /^\d+(?:\.\d+){0,3}$/.test(hostname)) return '';
    return url.href;
  } catch {
    return '';
  }
}

function updateImagePreview(urlInput, fileInput, preview) {
  if (!preview) return;
  const previousObjectUrl = preview.dataset.objectUrl;
  if (previousObjectUrl) URL.revokeObjectURL(previousObjectUrl);
  delete preview.dataset.objectUrl;

  const file = fileInput?.files?.[0];
  if (file && (!file.type.startsWith('image/') || file.size > 8 * 1024 * 1024)) {
    preview.replaceChildren();
    preview.hidden = true;
    return;
  }
  const source = file ? URL.createObjectURL(file) : safeImageUrl(urlInput?.value);
  if (!source) {
    preview.replaceChildren();
    preview.hidden = true;
    return;
  }
  if (file) preview.dataset.objectUrl = source;
  const image = new Image();
  image.alt = 'फीचर इमेज प्रिव्यू';
  image.addEventListener('error', () => {
    const objectUrl = preview.dataset.objectUrl;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    delete preview.dataset.objectUrl;
    const message = document.createElement('p');
    message.textContent = 'इस इमेज का प्रिव्यू लोड नहीं हो सका।';
    preview.replaceChildren(message);
  }, { once: true });
  image.src = source;
  preview.replaceChildren(image);
  preview.hidden = false;
}

async function uploadImageToCloudinary(file) {
  const signedResponse = await fetch('/api/media/sign', { method: 'POST' });
  const signature = await signedResponse.json();
  if (!signedResponse.ok) throw new Error(signature.error || 'Cloudinary upload अभी उपलब्ध नहीं है।');
  const uploadData = new FormData();
  uploadData.set('file', file);
  uploadData.set('api_key', signature.apiKey);
  uploadData.set('timestamp', signature.timestamp);
  uploadData.set('folder', signature.folder);
  uploadData.set('signature', signature.signature);
  const response = await fetch(`https://api.cloudinary.com/v1_1/${signature.cloudName}/image/upload`, { method: 'POST', body: uploadData });
  const asset = await response.json();
  if (!response.ok) throw new Error(asset.error?.message || 'Cloudinary upload विफल हुआ।');
  const imageUrl = safeImageUrl(asset.secure_url);
  if (!imageUrl) throw new Error('Cloudinary ने मान्य HTTPS इमेज URL नहीं लौटाया।');
  return imageUrl;
}

function formatDate(value) {
  if (!value) return 'अभी तक नहीं';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('hi-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'अज्ञात';
}

function renderStories() {
  const canManage = ['SUPER_ADMIN', 'ADMIN', 'EDITOR'].includes(currentUser?.role);
  const canAdminReview = ['SUPER_ADMIN', 'ADMIN'].includes(currentUser?.role);
  const counts = {
    all: Number(inboxCounts.all ?? stories.length),
    review: Number(inboxCounts.review ?? stories.filter(story => story.status === 'review').length),
    draft: Number(inboxCounts.draft ?? stories.filter(story => ['draft', 'verified'].includes(story.status)).length),
    approved: Number(inboxCounts.approved ?? stories.filter(story => story.status === 'approved').length)
  };
  $('#total').textContent = counts.all;
  $('#pending').textContent = counts.review;
  $('#ready').textContent = readyToPublishCount;
  $('#nav-count').textContent = counts.all;
  $('#all-count').textContent = counts.all;
  $('#review-count').textContent = counts.review;
  $('#draft-count').textContent = counts.draft;
  $('#approved-count').textContent = counts.approved;
  $('#published-count').textContent = Number(inboxCounts.published ?? stories.filter(story => story.status === 'published').length);
  const moreStories = $('#load-more-stories');
  moreStories.hidden = stories.length >= storyTotal;
  moreStories.textContent = `${Math.max(0, storyTotal - stories.length)} और खबरें लोड करें`;

  const shown = storyFilter === 'all' ? stories : stories.filter(story => {
    if (storyFilter === 'draft') return ['draft', 'verified'].includes(story.status);
    if (storyFilter === 'approved') return story.status === 'approved';
    return story.status === storyFilter;
  });
  $('#story-list').innerHTML = shown.length ? shown.map(story => {
    const sourceLink = safeExternalUrl(story.sourceUrl);
    const statusLabel = { review: 'समीक्षा बाकी', draft: 'ड्राफ्ट', verified: 'सत्यापित', approved: 'स्वीकृत', published: 'प्रकाशित', rejected: 'अस्वीकृत' }[story.status] || 'समीक्षा बाकी';
    const controls = [];
    const manualReview = story.requiresAdminVerification === true;
    const canReview = !manualReview || canAdminReview;
    if (canManage && ['draft', 'review', 'verified'].includes(story.status)) controls.push(`<button class="mini-btn" data-action="ai" data-id="${escapeHtml(story.id)}">✳ AI मसौदा</button>`);
    if (canManage && canReview && ['draft', 'review'].includes(story.status)) controls.push(`<button class="mini-btn ok" data-action="VERIFIED" data-id="${escapeHtml(story.id)}">${icon('shield-check')} सत्यापित</button>`);
    const sensitiveReviewPending = manualReview && story.sensitiveReviewRequired && !story.sensitiveVerified;
    if (canManage && canReview && story.status === 'verified' && sensitiveReviewPending) controls.push(`<button class="mini-btn ok" data-action="SENSITIVE_VERIFIED" data-id="${escapeHtml(story.id)}">${icon('shield-check')} अतिरिक्त सत्यापन</button>`);
    if (canManage && canReview && ['draft', 'review', 'verified'].includes(story.status) && (!manualReview || story.status === 'verified') && !sensitiveReviewPending) controls.push(`<button class="mini-btn ok" data-action="APPROVED" data-id="${escapeHtml(story.id)}">${icon('check-circle')} स्वीकृत करें</button>`);
    if (canManage && ['review', 'draft', 'verified'].includes(story.status)) controls.push(`<button class="mini-btn reject-btn" data-action="REJECTED" data-id="${escapeHtml(story.id)}">${icon('x-circle')} अस्वीकार</button>`);
    if (canManage && story.status !== 'published' && story.status !== 'rejected') controls.push(`<button class="mini-btn" data-action="edit-story" data-id="${escapeHtml(story.id)}">${icon('pencil')} संपादित करें</button>`);
    if (canManage && story.status === 'approved') controls.push(`<button class="mini-btn publish-btn" data-action="PUBLISHED" data-id="${escapeHtml(story.id)}">${icon('send')} प्रकाशित करें</button>`);
    if (canManage) controls.push(`<button class="mini-btn delete-btn" data-action="delete" data-id="${escapeHtml(story.id)}">${icon('trash-2')} हटाएं</button>`);
    const badgeClass = story.status === 'published' ? 'published' : story.status === 'approved' ? 'approved' : story.status === 'verified' ? 'verified' : story.status === 'rejected' ? 'rejected' : story.status === 'draft' ? 'draft' : 'review';
    const selection = canManage ? `<label class="story-select"><input type="checkbox" data-select-story="${escapeHtml(story.id)}" ${selectedStoryIds.has(story.id) ? 'checked' : ''} aria-label="खबर चुनें: ${escapeHtml(story.title)}"></label>` : '';
    return `<article class="story ${selectedStoryIds.has(story.id) ? 'selected' : ''}">${selection}<div class="story-content"><div class="story-top"><div><h3>${escapeHtml(story.title)}</h3><p>${escapeHtml(story.summary || story.body || '')}</p></div><span class="badge ${badgeClass}">${story.status === 'published' ? icon('globe', 13) : story.status === 'review' ? icon('clock', 13) : ''}${statusLabel}</span></div><div class="story-meta"><span>${escapeHtml(story.sourceName || 'न्यूज़रूम')}</span><span class="sep">•</span><span>${escapeHtml(story.region || story.location || 'क्षेत्र नहीं दिया')}</span><span class="sep">•</span><span>${formatDate(story.discoveredAt || story.createdAt)}</span>${story.sourcePublishedAt ? `<span class="sep">•</span><span>स्रोत तारीख ${formatDate(story.sourcePublishedAt)}</span>` : ''}${sensitiveReviewPending ? '<span class="badge review">अतिरिक्त सत्यापन बाकी</span>' : ''}</div><div class="story-actions">${sourceLink ? `<a class="mini-btn" href="${escapeHtml(sourceLink)}" target="_blank" rel="noopener noreferrer">मूल खबर खोलें ↗</a>` : ''}${controls.join('')}</div></div></article>`;
  }).join('') : '<div class="empty"><div class="empty-icon">▤</div>अभी यहाँ कोई खबर नहीं है।<br>सुपर एडमिन RSS source जोड़ सकता है।</div>';
  renderSelectionControls(shown);
}

function renderSelectionControls(shown) {
  const canManage = ['SUPER_ADMIN', 'ADMIN', 'EDITOR'].includes(currentUser?.role);
  document.querySelector('.selection-toolbar').hidden = !canManage;
  if (!canManage) {
    $('#bulk-action-bar').hidden = true;
    return;
  }
  const selected = getSelectedStories();
  const eligibleCount = selected.filter(isPublishEligible).length;
  const ineligibleCount = selected.length - eligibleCount;
  const selectAll = $('#select-all-stories');
  selectAll.checked = shown.length > 0 && shown.every(story => selectedStoryIds.has(story.id));
  selectAll.indeterminate = shown.some(story => selectedStoryIds.has(story.id)) && !selectAll.checked;
  $('#selection-count').textContent = `${selected.length} चुनीं · ${eligibleCount} पात्र · ${ineligibleCount} अपात्र`;
  $('#deselect-all').disabled = !selected.length;
  $('#bulk-selected-count').textContent = selected.length;
  $('#bulk-eligible-count').textContent = `${eligibleCount} पात्र`;
  $('#bulk-action-bar').hidden = !selected.length;
  $('#bulk-publish').disabled = !eligibleCount;
  $('#bulk-publish').title = eligibleCount
    ? `${eligibleCount} सत्यापित और स्वीकृत खबरें प्रकाशित करें`
    : 'प्रकाशित करने के लिए कोई सत्यापित और स्वीकृत खबर नहीं चुनी गई';
}

function isPublishEligible(story) {
  return story?.status === 'approved' && story.verified === true;
}

function getSelectedStories() {
  return [...selectedStoryIds].map(id =>
    selectedStoryRecords.get(id) || stories.find(story => story.id === id)
  ).filter(Boolean);
}

function renderSecurityState(user) {
  const panel = $('#security-panel');
  const unlocked = Boolean(user);
  panel.classList.toggle('unlocked', unlocked);
  panel.classList.toggle('locked', !unlocked);
  $('#security-icon').innerHTML = icon(unlocked ? 'lock-keyhole-open' : 'lock-keyhole', 23);
  $('#security-title').textContent = unlocked ? 'डैशबोर्ड अनलॉक है' : 'डैशबोर्ड लॉक है';
  $('#security-copy').textContent = unlocked
    ? `${user.email} · ${user.role.replaceAll('_', ' ')}`
    : 'प्रकाशन और संपादन के लिए लॉगिन करें।';
  $('#security-state').textContent = unlocked ? 'सुरक्षित सत्र' : 'लॉक्ड';
  const lockButton = $('#dashboard-lock');
  lockButton.hidden = !unlocked;
  lockButton.innerHTML = `${icon('lock-keyhole')} डैशबोर्ड लॉक करें`;
}

function showActionConfirmation({ title, message, confirmLabel, danger = false, iconName = 'shield-check', metrics = null }) {
  const dialog = $('#action-confirm-dialog');
  const button = $('#confirm-action');
  $('#confirm-icon').innerHTML = icon(iconName, 22);
  $('#confirm-title').textContent = title;
  $('#confirm-copy').textContent = message;
  const metricsElement = $('#confirm-metrics');
  metricsElement.hidden = !metrics;
  metricsElement.replaceChildren();
  if (metrics) {
    for (const [label, value, style] of metrics) {
      const item = document.createElement('div');
      item.className = `confirm-metric ${style || ''}`;
      const amount = document.createElement('strong');
      amount.textContent = value;
      const caption = document.createElement('span');
      caption.textContent = label;
      item.append(amount, caption);
      metricsElement.append(item);
    }
  }
  button.textContent = confirmLabel;
  button.classList.toggle('danger', danger);
  dialog.returnValue = '';
  return new Promise(resolve => {
    const handleClose = () => resolve(dialog.returnValue === 'confirm');
    dialog.addEventListener('close', handleClose, { once: true });
    dialog.showModal();
  });
}

async function runBulkAction(action) {
  const selected = getSelectedStories();
  const ids = selected.map(story => story.id);
  if (!ids.length) return;
  const deleting = action === 'DELETE';
  const eligibleCount = selected.filter(isPublishEligible).length;
  const ineligibleCount = selected.length - eligibleCount;
  if (!deleting && !eligibleCount) {
    toast('प्रकाशित करने के लिए कोई सत्यापित और स्वीकृत खबर नहीं चुनी गई।');
    return;
  }
  const confirmed = await showActionConfirmation({
    title: deleting ? 'चुनी खबरें हटाएं?' : 'Publish all selected news?',
    message: deleting
      ? `${ids.length} खबरें स्थायी रूप से हटेंगी। यह कार्रवाई वापस नहीं की जा सकती।`
      : 'Are you sure you want to publish all selected news?',
    confirmLabel: deleting ? 'हटाएं' : 'Confirm Publish',
    danger: deleting,
    iconName: deleting ? 'trash-2' : 'globe',
    metrics: deleting ? null : [
      ['Total selected', selected.length, 'total'],
      ['Eligible to publish', eligibleCount, 'eligible'],
      ['Not eligible', ineligibleCount, 'ineligible']
    ]
  });
  if (!confirmed) return;

  const button = deleting ? $('#bulk-delete') : $('#bulk-publish');
  button.disabled = true;
  button.classList.add('is-loading');
  const selectionControls = [
    $('#select-all-eligible'),
    $('#select-all-stories'),
    $('#deselect-all'),
    $('#bulk-clear'),
    ...document.querySelectorAll('#story-list input[type="checkbox"]')
  ];
  for (const control of selectionControls) control.disabled = true;
  $('#bulk-delete').disabled = true;
  $('#bulk-publish').disabled = true;
  const previousSelection = new Map(selected.map(story => [story.id, story]));
  const results = [];
  const progress = $('#bulk-progress');
  progress.hidden = false;
  $('#bulk-progress-label').textContent = deleting ? 'खबरें हटाई जा रही हैं…' : 'खबरें प्रकाशित हो रही हैं…';
  $('#bulk-progress-count').textContent = `0 / ${ids.length}`;
  $('#bulk-progress-fill').style.width = '0%';
  $('#bulk-progress-fill').setAttribute('aria-valuemax', String(ids.length));
  try {
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      try {
        const response = await fetch('/api/articles/bulk', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action, ids: batch })
        });
        let result;
        try { result = await response.json(); } catch { result = null; }
        if (!response.ok) {
          results.push(...batch.map(id => ({ id, status: 'FAILED', error: result?.error || 'अनुरोध पूरा नहीं हुआ।' })));
        } else if (!Array.isArray(result?.results)) {
          results.push(...batch.map(id => ({ id, status: 'FAILED', error: 'सर्वर से अमान्य परिणाम मिला; खबर की स्थिति फिर जाँचें।' })));
        } else {
          const batchResults = new Map(result.results
            .filter(item => item && typeof item.id === 'string' && batch.includes(item.id))
            .map(item => [item.id, item]));
          const successStatus = deleting ? 'DELETED' : 'PUBLISHED';
          for (const id of batch) {
            const item = batchResults.get(id);
            results.push(item && (item.status === 'FAILED' || item.status === successStatus)
              ? item
              : { id, status: 'FAILED', error: 'सर्वर से अधूरा या अमान्य परिणाम मिला; खबर की स्थिति फिर जाँचें।' });
          }
        }
      } catch {
        results.push(...batch.map(id => ({ id, status: 'FAILED', error: 'नेटवर्क त्रुटि; खबर की स्थिति फिर जाँचें।' })));
      }
      const completed = Math.min(offset + batch.length, ids.length);
      $('#bulk-progress-count').textContent = `${completed} / ${ids.length}`;
      $('#bulk-progress-fill').style.width = `${Math.round(completed / ids.length * 100)}%`;
      $('#bulk-progress-fill').setAttribute('aria-valuenow', String(completed));
    }
    selectedStoryIds.clear();
    selectedStoryRecords.clear();
    for (const result of results) {
      if (result.status === 'FAILED') {
        selectedStoryIds.add(result.id);
        selectedStoryRecords.set(result.id, previousSelection.get(result.id));
      }
    }
    const successCount = results.filter(result => result.status !== 'FAILED').length;
    const failedCount = results.length - successCount;
    toast(failedCount ? `${successCount} पूरी · ${failedCount} विफल।` : deleting ? `${successCount} खबरें हटाई गईं।` : `${successCount} खबरें प्रकाशित हुईं।`);
    try { await load(); }
    catch { toast('कार्रवाई पूरी हुई, लेकिन सूची रिफ्रेश नहीं हो सकी।'); }
    showBulkActionResults(results, previousSelection, successCount, failedCount);
  } catch (error) {
    toast(error.message || 'Bulk कार्रवाई में त्रुटि हुई।');
  } finally {
    progress.hidden = true;
    button.classList.remove('is-loading');
    for (const control of selectionControls) control.disabled = false;
    $('#bulk-delete').disabled = false;
    renderStories();
  }
}

function showBulkActionResults(results, selected, successCount, failedCount) {
  const dialog = $('#bulk-results-dialog');
  const resultIcon = $('#bulk-results-icon');
  resultIcon.innerHTML = icon(failedCount ? 'x-circle' : 'check-circle', 22);
  resultIcon.classList.toggle('has-failures', failedCount > 0);
  resultIcon.classList.toggle('success', failedCount === 0);
  $('#bulk-results-summary').textContent = `${successCount} सफल · ${failedCount} विफल`;
  const failures = results.filter(result => result.status === 'FAILED');
  $('#bulk-results-list').innerHTML = failures.length
    ? failures.map(result => `<li class="failure"><strong>${escapeHtml(selected.get(result.id)?.title || result.id)}</strong><span>${escapeHtml(result.error || 'कार्रवाई पूरी नहीं हुई।')}</span></li>`).join('')
    : '<li class="success">सभी चुनी गई खबरों पर कार्रवाई पूरी हुई।</li>';
  dialog.showModal();
}

async function selectAllEligibleStories() {
  const button = $('#select-all-eligible');
  const progress = $('#selection-scan');
  const fill = $('#selection-scan-progress');
  button.disabled = true;
  button.classList.add('is-loading');
  $('#select-all-stories').disabled = true;
  $('#deselect-all').disabled = true;
  $('#bulk-clear').disabled = true;
  $('#bulk-publish').disabled = true;
  $('#bulk-delete').disabled = true;
  document.querySelectorAll('#story-list input[type="checkbox"]').forEach(checkbox => { checkbox.disabled = true; });
  progress.hidden = false;
  fill.setAttribute('role', 'progressbar');
  fill.setAttribute('aria-valuemin', '0');
  fill.setAttribute('aria-valuemax', '100');
  fill.setAttribute('aria-valuenow', '0');
  fill.style.width = '0%';
  $('#selection-scan-label').textContent = 'सभी पेजों में पात्र खबरें खोज रहे हैं…';
  const eligible = new Map();
  try {
    const pageSize = 100;
    let total = 0;
    let scanned = 0;
    for (let page = 1; page === 1 || scanned < total; page++) {
      const response = await fetch(`/api/articles?page=${page}&limit=${pageSize}&status=APPROVED`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'खबरों की सूची लोड नहीं हो सकी।');
      total = Number(result.total) || 0;
      for (const article of result.items) {
        scanned++;
        if (article.status === 'APPROVED' && article.verified === true) {
          eligible.set(article.id, {
            id: article.id, title: article.title, verified: true, status: toUiStatus(article.status)
          });
        }
      }
      const progressPercent = total ? Math.min(100, Math.round(scanned / total * 100)) : 100;
      fill.style.width = `${progressPercent}%`;
      fill.setAttribute('aria-valuenow', String(progressPercent));
      $('#selection-scan-label').textContent = `${scanned} / ${total} खबरें जाँचीं`;
      if (!result.items.length) break;
    }
    selectedStoryIds.clear();
    selectedStoryRecords.clear();
    for (const [id, article] of eligible) {
      selectedStoryIds.add(id);
      selectedStoryRecords.set(id, article);
    }
    for (const story of stories) {
      if (eligible.has(story.id)) selectedStoryRecords.set(story.id, story);
    }
    renderStories();
    toast(`${eligible.size} सत्यापित और स्वीकृत खबरें चुनी गईं।`);
  } catch (error) {
    toast(error.message || 'पात्र खबरें चुनते समय त्रुटि हुई।');
  } finally {
    progress.hidden = true;
    button.disabled = false;
    button.classList.remove('is-loading');
    $('#select-all-stories').disabled = false;
    $('#bulk-clear').disabled = false;
    $('#bulk-delete').disabled = false;
    renderStories();
  }
}

document.querySelectorAll('.icon-slot[data-icon]').forEach(element => {
  element.innerHTML = icon(element.dataset.icon);
});

function populateSelect(select, values, selected = '') {
  if (!select) return;
  select.innerHTML = values.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('');
  if (values.includes(selected)) select.value = selected;
}

function aiDraftValues() {
  return {
    headline: $('#ai-title').value,
    summary: $('#ai-summary').value,
    body: $('#ai-body').value,
    category: $('#ai-category').value,
    location: $('#ai-location').value,
    seoTitle: $('#ai-seo-title').value,
    seoDescription: $('#ai-seo-description').value,
    needsVerification: $('#ai-verification').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
  };
}

function showAiDraft(record) {
  const draft = record.draft;
  const form = $('#ai-draft-form');
  form.dataset.id = record.id;
  form.dataset.articleId = record.articleId;
  $('#ai-title').value = draft.headline || '';
  $('#ai-summary').value = draft.summary || '';
  $('#ai-body').value = draft.body || '';
  populateSelect($('#ai-category'), appConfig.categories, draft.category);
  populateSelect($('#ai-location'), [...new Set([...appConfig.locations, ...appConfig.articleLocations])], draft.location);
  $('#ai-seo-title').value = draft.seoTitle || '';
  $('#ai-seo-description').value = draft.seoDescription || '';
  $('#ai-verification').value = (draft.needsVerification || []).join('\n');
  $('#ai-facts').textContent = draft.needsVerification?.length
    ? 'सत्यापन जरूरी: ' + draft.needsVerification.join(' · ')
    : 'Model ने अतिरिक्त तथ्य नहीं बताए; फिर भी हर तथ्य मूल स्रोत से जाँचें।';
  const canApprove = ['SUPER_ADMIN', 'ADMIN'].includes(currentUser?.role);
  $('#ai-approve').hidden = !canApprove;
  $('#ai-reject').hidden = !canApprove;
  $('#ai-dialog').showModal();
}

async function saveAiDraft({ quiet = false } = {}) {
  const form = $('#ai-draft-form');
  const response = await fetch(`/api/ai/drafts/${form.dataset.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ draft: aiDraftValues() })
  });
  const data = await response.json();
  if (!response.ok) {
    toast(data.error || 'AI draft सहेजा नहीं गया।');
    return false;
  }
  if (!quiet) toast('AI draft सहेजा गया; यह अभी प्रकाशित नहीं है।');
  return true;
}

async function openAiDraft(articleId) {
  let response = await fetch(`/api/articles/${articleId}/ai-draft`);
  if (response.status === 404) response = await fetch(`/api/ai/draft/${articleId}`, { method: 'POST' });
  const data = await response.json();
  if (!response.ok) {
    const retry = data.retryAfter ? ` ${data.retryAfter} सेकंड बाद पुनः प्रयास करें।` : '';
    throw new Error((data.error || 'AI draft नहीं बन पाया।') + retry);
  }
  showAiDraft(data);
}

function renderSources(sources, config) {
  const active = sources.filter(source => source.status === 'ACTIVE').length;
  const blocked = sources.filter(source => source.status === 'BLOCKED').length;
  $('#source-count').innerHTML = `${[active > 0, config.integrations.ai, config.integrations.facebook, config.integrations.instagram, config.integrations.cloudinary].filter(Boolean).length}<span class="unit"> / 5</span>`;
  $('#rss-status').textContent = active ? `${active} सक्रिय · ${blocked} अवरुद्ध` : blocked ? `${blocked} अवरुद्ध` : 'कोई सक्रिय feed नहीं';
  $('#rss-status').classList.toggle('off', !active);
  $('#ai-status').textContent = config.integrations.ai ? 'जुड़ा हुआ' : 'सेटअप बाकी';
  $('#ai-status').classList.toggle('off', !config.integrations.ai);
  $('#cloud-status').textContent = config.integrations.cloudinary ? 'जुड़ा हुआ' : 'सेटअप बाकी';
  $('#cloud-status').classList.toggle('off', !config.integrations.cloudinary);
  $('#meta-status').textContent = config.integrations.facebook || config.integrations.instagram ? 'जुड़ा हुआ' : 'सेटअप बाकी';
  $('#meta-status').classList.toggle('off', !config.integrations.facebook && !config.integrations.instagram);
  $('#locations').innerHTML = config.locations.map(location => `<span>${escapeHtml(location)}</span>`).join('');
  const statusLabels = { ACTIVE: 'सक्रिय', DISABLED: 'बंद', FAILED: 'त्रुटि', BLOCKED: 'अवरुद्ध', UNVERIFIED: 'सत्यापन बाकी' };
  $('#source-list').innerHTML = sources.length ? sources.map(source => {
    const status = source.status || (source.enabled ? 'UNVERIFIED' : 'DISABLED');
    const statusClass = status === 'ACTIVE' ? '' : status === 'BLOCKED' ? 'blocked' : status === 'FAILED' ? 'failed' : 'off';
    const lastErrorCode = source.lastErrorCode ? ` · ${escapeHtml(source.lastErrorCode)}` : '';
    return `<div class="source-list-row source-managed"><div class="source-managed-main"><span class="source-title">${escapeHtml(source.name)}</span><small>${escapeHtml(source.category)} · ${escapeHtml(source.region)}</small><small>अंतिम सफल fetch: ${formatDate(source.lastSuccess)} · पिछली जाँच: ${formatDate(source.lastFetched)} · मिले: ${Number(source.discoveredCount) || 0}</small>${source.lastError ? `<small class="source-error">त्रुटि${lastErrorCode}: ${escapeHtml(source.lastError)}</small>` : ''}</div><span class="status-pill ${statusClass}">${statusLabels[status] || 'सत्यापन बाकी'}</span><div class="source-buttons"><button class="mini-btn" data-source-action="test" data-source-id="${escapeHtml(source.id)}">टेस्ट</button><button class="mini-btn" data-source-action="edit" data-source-id="${escapeHtml(source.id)}">एडिट</button><button class="mini-btn" data-source-action="toggle" data-enabled="${source.enabled}" data-source-id="${escapeHtml(source.id)}">${source.enabled ? 'बंद करें' : 'चालू करें'}</button><button class="mini-btn" data-source-action="delete" data-source-id="${escapeHtml(source.id)}">हटाएं</button></div></div>`;
  }).join('') : '<div class="empty source-empty">अभी कोई RSS feed जोड़ा नहीं गया है। पहले किसी वास्तविक और उपलब्ध RSS/Atom URL को जाँचकर जोड़ें।</div>';
}

function renderAutomation(automation) {
  const ready = automation.schedulerReady;
  const enabled = automation.enabled;
  const state = $('#automation-state');
  state.textContent = !ready ? 'Token सेटअप बाकी' : enabled ? 'सक्रिय' : 'रुका हुआ';
  state.classList.toggle('off', !ready || !enabled);
  $('#automation-info').textContent = `${automation.interval} · पिछला रन ${formatDate(automation.lastRunAt)} · ${automation.jobs.length} हाल के jobs`;
  const button = $('#automation-toggle');
  button.disabled = !ready;
  button.textContent = enabled ? 'Automation रोकें' : 'Automation चालू करें';
  $('#automation-jobs').innerHTML = automation.jobs.length ? automation.jobs.slice(0, 4).map(job => `<div class="automation-job"><span>${formatDate(job.startedAt || job.createdAt)}</span><b>${escapeHtml(job.state)} · ${Number(job.added) || 0} नई</b></div>`).join('') : '<div class="automation-job"><span>अभी कोई run नहीं</span><b>—</b></div>';
}

async function showAuth() {
  const response = await fetch('/api/auth/me');
  if (!response.ok) throw new Error(`Authentication status unavailable (${response.status}).`);
  const data = await response.json();
  if (data.user) {
    currentUser = data.user;
    isSuperAdmin = data.user.role === 'SUPER_ADMIN';
    $('#auth-screen').hidden = true;
    renderSecurityState(data.user);
    return data.user;
  }
  currentUser = null;
  isSuperAdmin = false;
  renderSecurityState(null);
  isSetup = data.setupRequired;
  $('#auth-title').textContent = isSetup ? 'पहला Admin बनाएं' : 'संपादक लॉगिन';
  $('#auth-copy').textContent = isSetup ? 'यह account newsroom का SUPER_ADMIN होगा।' : 'डैशबोर्ड खोलने के लिए साइन इन करें।';
  $('#auth-submit').textContent = isSetup ? 'Admin account बनाएं' : 'लॉगिन';
  $('#auth-form [name=password]').autocomplete = isSetup ? 'new-password' : 'current-password';
  $('#auth-screen').hidden = false;
  return null;
}

async function load() {
  $('#dashboard-load-error').hidden = true;
  try {
    const user = currentUser || await showAuth();
    if (!user) return;
    const requests = [fetch(`/api/articles?page=1&limit=${storyPageSize}`), fetch('/api/config'), fetch('/api/dashboard')];
    if (isSuperAdmin) requests.push(fetch('/api/sources'), fetch('/api/automation/status'));
    const responses = await Promise.all(requests);
    if (responses.some(response => response.status === 401)) { currentUser = null; await showAuth(); return; }
    const [articlesResponse, configResponse, dashboardResponse, sourcesResponse, automationResponse] = responses;
    if (!articlesResponse.ok || !configResponse.ok || !dashboardResponse.ok || (isSuperAdmin && (!sourcesResponse.ok || !automationResponse.ok))) throw new Error('Dashboard data unavailable');
    const [articleResult, config, dashboard] = await Promise.all([articlesResponse.json(), configResponse.json(), dashboardResponse.json()]);
    appConfig = config;
    stories = articleResult.items.map(article => ({ ...article, status: toUiStatus(article.status) }));
    for (const story of stories) if (selectedStoryIds.has(story.id)) selectedStoryRecords.set(story.id, story);
    storyPage = articleResult.page || 1;
    storyTotal = Number(articleResult.total) || 0;
    inboxCounts = dashboard.inbox || { all: articleResult.total, review: dashboard.pending, draft: dashboard.drafts, approved: dashboard.approved, published: dashboard.published };
    readyToPublishCount = Number(dashboard.approved) || 0;
    populateSelect($('#ai-category'), config.categories, 'सहरसा');
    populateSelect($('#ai-location'), [...new Set([...config.locations, ...(config.articleLocations || [])])], config.locations[0]);
    populateSelect($('#story-category'), config.categories, 'सहरसा');
    populateSelect($('#story-location'), [...new Set([...config.locations, ...(config.articleLocations || [])])], config.locations[0]);
    $('#new-story').hidden = !['SUPER_ADMIN', 'ADMIN', 'EDITOR', 'REPORTER'].includes(user.role);
    if (isSuperAdmin) {
      const sources = await sourcesResponse.json();
      renderSources(sources, config);
      $('#source-editor').hidden = false;
      $('#ingest').hidden = false;
      $('#automation').hidden = false;
      populateSelect($('#source-category'), config.categories, 'सहरसा');
      populateSelect($('#source-region'), config.rssRegions || config.locations, 'Saharsa City');
      populateSelect($('#edit-story-category'), config.categories, 'सहरसा');
      renderAutomation(await automationResponse.json());
    } else {
      $('#source-editor').hidden = true;
      $('#ingest').hidden = true;
      $('#automation').hidden = true;
      $('#source-count').innerHTML = '<span class="unit">केवल SUPER_ADMIN</span>';
      $('#rss-status').textContent = 'केवल SUPER_ADMIN';
    }
    renderStories();
  } catch (error) {
    $('#dashboard-load-error').hidden = false;
    throw error;
  }
}

function beginSourceEdit(source) {
  const form = $('#source-form');
  form.elements.id.value = source.id;
  form.elements.name.value = source.name;
  form.elements.url.value = source.url;
  form.elements.category.value = source.category;
  form.elements.region.value = source.region;
  form.elements.enabled.checked = source.enabled;
  $('#source-editor-title').textContent = 'RSS source संपादित करें';
  $('#source-editor').open = true;
  $('#source-editor').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

const newStoryForm = $('#story-form');
const editStoryForm = $('#edit-story-form');
if (newStoryForm) {
  const urlInput = newStoryForm.elements.featuredImage;
  const fileInput = newStoryForm.elements.image;
  urlInput.addEventListener('input', () => updateImagePreview(urlInput, fileInput, $('#new-image-preview')));
  fileInput.addEventListener('change', () => updateImagePreview(urlInput, fileInput, $('#new-image-preview')));
}
if (editStoryForm) {
  const urlInput = editStoryForm.elements.featuredImage;
  const fileInput = editStoryForm.elements.image;
  urlInput.addEventListener('input', () => updateImagePreview(urlInput, fileInput, $('#edit-image-preview')));
  fileInput.addEventListener('change', () => updateImagePreview(urlInput, fileInput, $('#edit-image-preview')));
  $('#clear-edit-image').addEventListener('click', () => {
    urlInput.value = '';
    fileInput.value = '';
    updateImagePreview(urlInput, fileInput, $('#edit-image-preview'));
  });
}

$('#today').textContent = new Date().toLocaleDateString('hi-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
document.querySelectorAll('.filter').forEach(button => button.addEventListener('click', () => {
  document.querySelector('.filter.active')?.classList.remove('active');
  button.classList.add('active');
  storyFilter = button.dataset.filter;
  renderStories();
}));

$('#auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.currentTarget));
  const url = isSetup ? '/api/auth/setup' : '/api/auth/login';
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(values) });
  const data = await response.json();
  if (!response.ok) { $('#auth-error').textContent = data.error || 'प्रवेश नहीं हो पाया।'; return; }
  $('#auth-screen').hidden = true;
  $('#auth-error').textContent = '';
  currentUser = data.user;
  isSuperAdmin = data.user.role === 'SUPER_ADMIN';
  renderSecurityState(data.user);
  await load();
});

$('#new-story').onclick = () => $('#story-dialog').showModal();
$('#refresh').onclick = () => load().catch(() => toast('डैशबोर्ड अपडेट नहीं हो पाया।'));
$('#retry-dashboard').addEventListener('click', () => load().catch(() => toast('डैशबोर्ड लोड नहीं हो पाया।')));

$('#load-more-stories').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const nextPage = storyPage + 1;
    const response = await fetch(`/api/articles?page=${nextPage}&limit=${storyPageSize}`);
    if (response.status === 401) { currentUser = null; await showAuth(); return; }
    if (!response.ok) throw new Error('Story page unavailable');
    const result = await response.json();
    const existingIds = new Set(stories.map(story => story.id));
    stories.push(...result.items.filter(article => !existingIds.has(article.id)).map(article => ({ ...article, status: toUiStatus(article.status) })));
    storyPage = result.page || nextPage;
    storyTotal = Number(result.total) || storyTotal;
    renderStories();
  } catch { toast('बाकी खबरें लोड नहीं हो पाईं।'); }
  finally { button.disabled = false; }
});

$('#story-form').addEventListener('submit', async event => {
  if (event.submitter?.value === 'cancel') return;
  event.preventDefault();
  const raw = new FormData(event.currentTarget);
  const form = Object.fromEntries(raw);
  const file = raw.get('image');
  let featuredImage = safeImageUrl(form.featuredImage);
  if (form.featuredImage && !featuredImage) { toast('फीचर इमेज के लिए सुरक्षित HTTP(S) URL दें।'); return; }
  if (file?.size) {
    if (!file.type.startsWith('image/') || file.size > 8 * 1024 * 1024) { toast('8 MB तक की image चुनें।'); return; }
    try { featuredImage = await uploadImageToCloudinary(file); }
    catch (error) { toast(error.message || 'Cloudinary upload विफल हुआ।'); return; }
  }
  form.featuredImage = featuredImage;
  delete form.image;
  try {
    const response = await fetch('/api/articles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) });
    const data = await response.json();
    if (!response.ok) { toast(data.error || 'खबर सेव नहीं हुई'); return; }
    event.currentTarget.reset();
    $('#story-dialog').close();
    toast('खबर PENDING_REVIEW में भेजी गई। Admin सत्यापन और अनुमोदन के बाद ही प्रकाशित होगी।');
    await load();
  } catch (error) {
    toast(error.message || 'खबर सेव करते समय नेटवर्क त्रुटि हुई।');
  }
});

$('#story-list').addEventListener('click', async event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  if (button.dataset.action === 'edit-story') {
    const story = stories.find(item => item.id === button.dataset.id);
    if (!story) return;
    const form = $('#edit-story-form');
    form.dataset.id = story.id;
    form.elements.title.value = story.title;
    form.elements.summary.value = story.summary || '';
    $('#edit-story-category').value = story.category;
    form.elements.featuredImage.value = safeImageUrl(story.featuredImage);
    form.elements.image.value = '';
    updateImagePreview(form.elements.featuredImage, form.elements.image, $('#edit-image-preview'));
    $('#edit-story-dialog').showModal();
    return;
  }
  if (button.dataset.action === 'ai') {
    button.disabled = true;
    button.textContent = 'AI मसौदा बना रहा है…';
    try { await openAiDraft(button.dataset.id); }
    catch (error) { toast(error.message || 'AI draft नहीं बन पाया।'); }
    finally {
      button.disabled = false;
      button.textContent = '✳ AI मसौदा';
    }
    return;
  }
  let response;
  if (button.dataset.action === 'delete') {
    if (!await showActionConfirmation({
      title: 'यह खबर हटाएं?', message: 'यह खबर न्यूज़रूम से स्थायी रूप से हटेगी। यह कार्रवाई वापस नहीं की जा सकती।',
      confirmLabel: 'खबर हटाएं', danger: true, iconName: 'trash-2'
    })) return;
    button.disabled = true;
    button.classList.add('is-loading');
    try { response = await fetch(`/api/articles/${button.dataset.id}`, { method: 'DELETE' }); }
    catch { toast('खबर हटाते समय नेटवर्क त्रुटि हुई।'); return; }
    finally { button.disabled = false; button.classList.remove('is-loading'); }
  } else {
    if (button.dataset.action === 'SENSITIVE_VERIFIED' && !await showActionConfirmation({
      title: 'संवेदनशील खबर की अतिरिक्त पुष्टि?', message: 'मूल स्रोत और संवेदनशील दावों को दोबारा जाँचने के बाद ही आगे बढ़ें।',
      confirmLabel: 'अतिरिक्त सत्यापन दर्ज करें', iconName: 'shield-check'
    })) return;
    if (button.dataset.action === 'PUBLISHED' && !await showActionConfirmation({
      title: 'खबर प्रकाशित करें?', message: 'यह खबर सार्वजनिक वेबसाइट पर दिखाई देगी। मूल स्रोत और मानव सत्यापन की पुष्टि करें।',
      confirmLabel: 'अभी प्रकाशित करें', iconName: 'send'
    })) return;
    button.disabled = true;
    button.classList.add('is-loading');
    try {
      response = await fetch(`/api/articles/${button.dataset.id}/status`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: button.dataset.action })
      });
    } catch { toast('कार्रवाई करते समय नेटवर्क त्रुटि हुई।'); return; }
    finally { button.disabled = false; button.classList.remove('is-loading'); }
  }
  const data = response.status === 204 ? {} : await response.json();
  if (!response.ok) { toast(data.error || 'कार्रवाई पूरी नहीं हुई'); return; }
  const labels = { VERIFIED: 'सत्यापित', APPROVED: 'स्वीकृत', PUBLISHED: 'प्रकाशित', REJECTED: 'अस्वीकृत' };
  toast(button.dataset.action === 'delete' ? 'खबर हटाई गई।' : `खबर ${labels[button.dataset.action] || 'अपडेट'} हुई।`);
  await load();
});

$('#story-list').addEventListener('change', event => {
  const checkbox = event.target.closest('[data-select-story]');
  if (!checkbox) return;
  const story = stories.find(item => item.id === checkbox.dataset.selectStory);
  if (checkbox.checked) {
    selectedStoryIds.add(checkbox.dataset.selectStory);
    if (story) selectedStoryRecords.set(story.id, story);
  } else {
    selectedStoryIds.delete(checkbox.dataset.selectStory);
    selectedStoryRecords.delete(checkbox.dataset.selectStory);
  }
  renderStories();
});

$('#select-all-stories').addEventListener('change', event => {
  const visible = storyFilter === 'all' ? stories : stories.filter(story => {
    if (storyFilter === 'draft') return ['draft', 'verified'].includes(story.status);
    if (storyFilter === 'approved') return story.status === 'approved';
    return story.status === storyFilter;
  });
  for (const story of visible) {
    if (event.currentTarget.checked) {
      selectedStoryIds.add(story.id);
      selectedStoryRecords.set(story.id, story);
    } else {
      selectedStoryIds.delete(story.id);
      selectedStoryRecords.delete(story.id);
    }
  }
  renderStories();
});
$('#select-all-eligible').addEventListener('click', selectAllEligibleStories);
$('#bulk-publish').addEventListener('click', () => runBulkAction('PUBLISHED'));
$('#bulk-delete').addEventListener('click', () => runBulkAction('DELETE'));
const clearStorySelection = () => {
  selectedStoryIds.clear();
  selectedStoryRecords.clear();
  renderStories();
};
$('#bulk-clear').addEventListener('click', clearStorySelection);
$('#deselect-all').addEventListener('click', clearStorySelection);

$('#dashboard-lock').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  button.classList.add('is-loading');
  try {
    const response = await fetch('/api/auth/logout', { method: 'POST' });
    if (!response.ok) {
      const result = await response.json();
      throw new Error(result.error || 'डैशबोर्ड लॉक नहीं हो पाया।');
    }
    currentUser = null;
    isSuperAdmin = false;
    clearStorySelection();
    renderSecurityState(null);
    $('#auth-title').textContent = 'संपादक लॉगिन';
    $('#auth-copy').textContent = 'डैशबोर्ड अनलॉक करने के लिए साइन इन करें।';
    $('#auth-screen').hidden = false;
    $('#auth-form [name=password]').value = '';
    $('#auth-form [name=email]').focus();
    toast('सत्र लॉक किया गया।');
  } catch (error) {
    toast(error.message || 'डैशबोर्ड लॉक नहीं हो पाया।');
  } finally {
    button.disabled = false;
    button.classList.remove('is-loading');
  }
});

$('#edit-story-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const file = form.elements.image.files[0];
  let featuredImage = safeImageUrl(form.elements.featuredImage.value);
  if (form.elements.featuredImage.value && !featuredImage) { toast('फीचर इमेज के लिए सुरक्षित HTTP(S) URL दें।'); return; }
  if (file?.size) {
    if (!file.type.startsWith('image/') || file.size > 8 * 1024 * 1024) { toast('8 MB तक की image चुनें।'); return; }
    try { featuredImage = await uploadImageToCloudinary(file); }
    catch (error) { toast(error.message || 'Cloudinary upload विफल हुआ।'); return; }
  }
  const response = await fetch(`/api/articles/${form.dataset.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: form.elements.title.value,
      summary: form.elements.summary.value,
      category: form.elements.category.value,
      featuredImage
    })
  });
  const data = await response.json();
  if (!response.ok) { toast(data.error || 'खबर संपादित नहीं हुई'); return; }
  $('#edit-story-dialog').close();
  toast('खबर अपडेट हुई।');
  await load();
});
$('#edit-story-cancel').onclick = () => $('#edit-story-dialog').close();
$('#edit-story-cancel-footer').onclick = () => $('#edit-story-dialog').close();

$('#ai-save').addEventListener('click', () => saveAiDraft().catch(() => toast('AI draft सहेजते समय सेवा त्रुटि हुई।')));
$('#ai-draft-form').addEventListener('submit', event => event.preventDefault());
$('#ai-close').onclick = () => $('#ai-dialog').close();
$('#ai-approve').addEventListener('click', async () => {
  const form = $('#ai-draft-form');
  if (!form.reportValidity()) return;
  if (!confirm('स्रोत और AI draft को जाँचकर Admin approval दें? इससे खबर publish नहीं होगी; publish अलग से करना होगा।')) return;
  const button = $('#ai-approve');
  button.disabled = true;
  try {
    if (!await saveAiDraft({ quiet: true })) return;
    const response = await fetch(`/api/ai/drafts/${form.dataset.id}/status`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'APPROVED' })
    });
    const data = await response.json();
    if (!response.ok) { toast(data.error || 'AI draft approve नहीं हुआ।'); return; }
    $('#ai-dialog').close();
    toast('Admin approval हो गया; खबर अब अलग publish action के लिए तैयार है।');
    await load();
  } catch (error) {
    toast(error.message || 'AI draft approve करते समय सेवा त्रुटि हुई।');
  } finally {
    button.disabled = false;
  }
});
$('#ai-reject').addEventListener('click', async () => {
  const form = $('#ai-draft-form');
  if (!confirm('इस AI draft को reject करें? मूल खबर publish नहीं होगी।')) return;
  const button = $('#ai-reject');
  button.disabled = true;
  try {
    const response = await fetch(`/api/ai/drafts/${form.dataset.id}/status`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'REJECTED' })
    });
    const data = await response.json();
    if (!response.ok) { toast(data.error || 'AI draft reject नहीं हुआ।'); return; }
    $('#ai-dialog').close();
    toast('AI draft reject किया गया।');
    await load();
  } catch (error) {
    toast(error.message || 'AI draft reject करते समय सेवा त्रुटि हुई।');
  } finally {
    button.disabled = false;
  }
});

$('#ingest').onclick = async () => {
  const button = $('#ingest');
  button.disabled = true;
  button.textContent = 'RSS जांच रहे हैं…';
  try {
    const response = await fetch('/api/ingest', { method: 'POST' });
    const data = await response.json();
    toast(response.ok ? `${data.added} नई खबरें मिलीं · ${data.duplicates} duplicate छोड़ीं।` : data.error || 'RSS जांच नहीं हुई।');
    await load();
  } catch { toast('RSS जांच पूरी नहीं हुई।'); }
  finally { button.disabled = false; button.innerHTML = 'अभी RSS जांचें <span>→</span>'; }
};

$('#source-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = { name: form.elements.name.value, url: form.elements.url.value, category: form.elements.category.value, region: form.elements.region.value, enabled: form.elements.enabled.checked };
  const id = form.elements.id.value;
  const response = await fetch(id ? `/api/sources/${id}` : '/api/sources', { method: id ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(values) });
  const data = response.status === 204 ? {} : await response.json();
  if (!response.ok) { toast(data.error || 'RSS feed सेव नहीं हुई'); return; }
  form.reset();
  form.elements.id.value = '';
  form.elements.enabled.checked = false;
  $('#source-editor-title').textContent = '＋ RSS source जोड़ें';
  $('#source-editor').open = false;
  toast(id ? 'RSS source अपडेट हुई।' : `Feed सत्यापित और सेव हुई · ${data.testedItems ?? 'validated'}`);
  await load();
});

$('#source-cancel').onclick = () => {
  const form = $('#source-form');
  form.reset();
  form.elements.id.value = '';
  form.elements.enabled.checked = false;
  $('#source-editor-title').textContent = '＋ RSS source जोड़ें';
  $('#source-editor').open = false;
};

$('#source-list').addEventListener('click', async event => {
  const button = event.target.closest('[data-source-action]');
  if (!button) return;
  const source = await fetch('/api/sources').then(response => response.ok ? response.json() : []);
  const current = source.find(item => item.id === button.dataset.sourceId);
  if (!current) { toast('RSS source नहीं मिली।'); return; }
  const action = button.dataset.sourceAction;
  if (action === 'edit') { beginSourceEdit(current); return; }
  if (action === 'delete') {
    if (!confirm('RSS source हटाएं? पहले से मिली खबरें सुरक्षित रहेंगी।')) return;
    const response = await fetch(`/api/sources/${current.id}`, { method: 'DELETE' });
    if (!response.ok) { toast('RSS source हट नहीं सकी।'); return; }
    toast('RSS source हटाई गई।');
    await load();
    return;
  }
  if (action === 'toggle') {
    const response = await fetch(`/api/sources/${current.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: !current.enabled }) });
    const data = response.status === 204 ? {} : await response.json();
    if (!response.ok) { toast(data.error || 'RSS status नहीं बदला'); return; }
    toast(current.enabled ? 'RSS source बंद हुई।' : 'Feed जाँचकर सक्रिय हुई।');
    await load();
    return;
  }
  if (action === 'test') {
    button.disabled = true;
    const response = await fetch(`/api/sources/${current.id}/test`, { method: 'POST' });
    const data = await response.json();
    toast(response.ok ? `Feed ठीक है · ${data.itemCount} items` : data.error || 'Feed जाँच असफल');
    await load();
  }
});

$('#automation-toggle').onclick = async () => {
  const enabled = $('#automation-state').textContent !== 'सक्रिय';
  const response = await fetch('/api/automation/control', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) });
  const data = await response.json();
  if (!response.ok) { toast(data.error || 'Automation setting नहीं बदली'); return; }
  toast(enabled ? 'Automation चालू है।' : 'Automation रोक दिया।');
  await load();
};

showAuth().then(user => user && load()).catch(() => {
  $('#dashboard-load-error').hidden = false;
  toast('सर्वर से संपर्क नहीं हो पाया।');
});
