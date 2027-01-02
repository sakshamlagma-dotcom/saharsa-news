const $ = selector => document.querySelector(selector);
let stories = [];
let storyFilter = 'all';
let isSetup = false;
let isSuperAdmin = false;
let currentUser = null;
let appConfig = null;
let inboxCounts = { all: 0, review: 0, draft: 0, approved: 0 };
let readyToPublishCount = 0;
let urlImportId = '';
const selectedStoryIds = new Set();
const selectedStoryRecords = new Map();
let storyPage = 1;
let storyTotal = 0;
const storyPageSize = 100;
const iconPaths = {
  'alert-circle': '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
  'cloud': '<path d="M20 16.2A4.5 4.5 0 0 0 18.5 7.4 6 6 0 0 0 7 8.5a4 4 0 0 0 .5 7.9H20Z"/>',
  'pause': '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  'play': '<path d="m7 4 14 8-14 8V4Z"/>',
  'check-square': '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m9 12 2 2 4-4"/>',
  'check-circle': '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  'clock': '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>',
  'external-link': '<path d="M15 3h6v6M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  'plug-zap': '<path d="M12 22v-5M9 8V2M15 8V2M5 8h14v4a7 7 0 0 1-14 0V8Z"/><path d="m13 12-2 3h3l-2 3"/>',
  'rss': '<path d="M5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z"/><path d="M3 10a11 11 0 0 1 11 11M3 4a17 17 0 0 1 17 17"/>',
  'share-2': '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 10.5 6.8-4M8.6 13.5l6.8 4"/>',
  'sparkles': '<path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3Z"/><path d="m19 14 1.1 2.9L23 18l-2.9 1.1L19 22l-1.1-2.9L15 18l2.9-1.1L19 14ZM5 2l.8 2.2L8 5l-2.2.8L5 8l-.8-2.2L2 5l2.2-.8L5 2Z"/>',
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
  'user-plus': '<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/>',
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

const categoryLabels = {
  'सहरसा': 'Saharsa', 'राजनीति': 'Politics', 'अपराध': 'Crime', 'शिक्षा': 'Education',
  'रोजगार': 'Jobs', 'स्वास्थ्य': 'Health', 'खेल': 'Sports', 'व्यापार': 'Business',
  'गांव की खबरें': 'Village news', 'सरकारी योजनाएं': 'Government schemes',
  'बिहार': 'Bihar', 'देश': 'National', 'मौसम': 'Weather', 'अन्य': 'Other'
};

function displayLabel(value) {
  return categoryLabels[String(value)] || String(value ?? '');
}

function adminError(value, fallback) {
  const message = String(value || '');
  return message && !/[\u0900-\u097F]/.test(message) ? message : fallback;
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
  image.alt = 'Feature image preview';
  image.addEventListener('error', () => {
    const objectUrl = preview.dataset.objectUrl;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    delete preview.dataset.objectUrl;
    const message = document.createElement('p');
    message.textContent = 'The image preview could not be loaded.';
    preview.replaceChildren(message);
  }, { once: true });
  image.src = source;
  preview.replaceChildren(image);
  preview.hidden = false;
}

async function uploadImageToCloudinary(file) {
  const signedResponse = await fetch('/api/media/sign', { method: 'POST' });
  const signature = await signedResponse.json();
  if (!signedResponse.ok) throw new Error(adminError(signature.error, 'Cloudinary upload is not available right now.'));
  const uploadData = new FormData();
  uploadData.set('file', file);
  uploadData.set('api_key', signature.apiKey);
  uploadData.set('timestamp', signature.timestamp);
  uploadData.set('folder', signature.folder);
  uploadData.set('signature', signature.signature);
  const response = await fetch(`https://api.cloudinary.com/v1_1/${signature.cloudName}/image/upload`, { method: 'POST', body: uploadData });
  const asset = await response.json();
  if (!response.ok) throw new Error(adminError(asset.error?.message, 'Cloudinary upload failed.'));
  const imageUrl = safeImageUrl(asset.secure_url);
  if (!imageUrl) throw new Error('Cloudinary did not return a valid HTTPS image URL.');
  return imageUrl;
}

function formatDate(value) {
  if (!value) return 'Not checked yet';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Unknown';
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
  moreStories.textContent = `Load ${Math.max(0, storyTotal - stories.length)} more stories`;

  const shown = storyFilter === 'all' ? stories : stories.filter(story => {
    if (storyFilter === 'draft') return ['draft', 'verified'].includes(story.status);
    if (storyFilter === 'approved') return story.status === 'approved';
    return story.status === storyFilter;
  });
  $('#story-list').innerHTML = shown.length ? shown.map(story => {
    const sourceLink = safeExternalUrl(story.sourceUrl);
    const statusLabel = { review: 'Needs review', draft: 'Draft', verified: 'Verified', approved: 'Approved', published: 'Published', rejected: 'Rejected' }[story.status] || 'Needs review';
    const controls = [];
    const manualReview = story.requiresAdminVerification === true;
    const canReview = !manualReview || canAdminReview;
    if (canManage && ['draft', 'review', 'verified'].includes(story.status)) controls.push(`<button class="mini-btn" data-action="ai" data-id="${escapeHtml(story.id)}">${icon('sparkles')} AI draft</button>`);
    if (canManage && canReview && ['draft', 'review'].includes(story.status)) controls.push(`<button class="mini-btn ok" data-action="VERIFIED" data-id="${escapeHtml(story.id)}">${icon('shield-check')} Verify</button>`);
    const sensitiveReviewPending = manualReview && story.sensitiveReviewRequired && !story.sensitiveVerified;
    if (canManage && canReview && story.status === 'verified' && sensitiveReviewPending) controls.push(`<button class="mini-btn ok" data-action="SENSITIVE_VERIFIED" data-id="${escapeHtml(story.id)}">${icon('shield-check')} Extra verification</button>`);
    if (canManage && canReview && ['draft', 'review', 'verified'].includes(story.status) && (!manualReview || story.status === 'verified') && !sensitiveReviewPending) controls.push(`<button class="mini-btn ok" data-action="APPROVED" data-id="${escapeHtml(story.id)}">${icon('check-circle')} Approve</button>`);
    if (canManage && ['review', 'draft', 'verified'].includes(story.status)) controls.push(`<button class="mini-btn reject-btn" data-action="REJECTED" data-id="${escapeHtml(story.id)}">${icon('x-circle')} Reject</button>`);
    if (canManage && story.status !== 'published' && story.status !== 'rejected') controls.push(`<button class="mini-btn" data-action="edit-story" data-id="${escapeHtml(story.id)}">${icon('pencil')} Edit</button>`);
    if (canManage && story.status === 'approved') controls.push(`<button class="mini-btn publish-btn" data-action="PUBLISHED" data-id="${escapeHtml(story.id)}">${icon('send')} Publish</button>`);
    if (canManage) controls.push(`<button class="mini-btn delete-btn" data-action="delete" data-id="${escapeHtml(story.id)}">${icon('trash-2')} Delete</button>`);
    const badgeClass = story.status === 'published' ? 'published' : story.status === 'approved' ? 'approved' : story.status === 'verified' ? 'verified' : story.status === 'rejected' ? 'rejected' : story.status === 'draft' ? 'draft' : 'review';
    const selection = canManage ? `<label class="story-select"><input type="checkbox" data-select-story="${escapeHtml(story.id)}" ${selectedStoryIds.has(story.id) ? 'checked' : ''} aria-label="Select story: ${escapeHtml(story.title)}"></label>` : '';
    return `<article class="story ${selectedStoryIds.has(story.id) ? 'selected' : ''}">${selection}<div class="story-content"><div class="story-top"><div><h3>${escapeHtml(story.title)}</h3><p>${escapeHtml(story.summary || story.body || '')}</p></div><span class="badge ${badgeClass}">${story.status === 'published' ? icon('globe', 13) : story.status === 'review' ? icon('clock', 13) : ''}${statusLabel}</span></div><div class="story-meta"><span>${escapeHtml(story.sourceName || 'Newsroom')}</span><span class="sep">•</span><span>${escapeHtml(story.region || story.location || 'Location not provided')}</span><span class="sep">•</span><span>${formatDate(story.discoveredAt || story.createdAt)}</span>${story.sourcePublishedAt ? `<span class="sep">•</span><span>Source date ${formatDate(story.sourcePublishedAt)}</span>` : ''}${sensitiveReviewPending ? '<span class="badge review">Extra verification needed</span>' : ''}</div><div class="story-actions">${sourceLink ? `<a class="mini-btn" href="${escapeHtml(sourceLink)}" target="_blank" rel="noopener noreferrer">${icon('external-link')} Open source</a>` : ''}${controls.join('')}</div></div></article>`;
  }).join('') : `<div class="empty"><span class="empty-icon">${icon('newspaper', 24)}</span><strong>No stories here yet</strong><span>New stories and checked RSS items will appear in this inbox.</span></div>`;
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
  $('#selection-count').textContent = `${selected.length} selected · ${eligibleCount} eligible · ${ineligibleCount} not ready`;
  $('#deselect-all').disabled = !selected.length;
  $('#bulk-selected-count').textContent = selected.length;
  $('#bulk-eligible-count').textContent = `${eligibleCount} eligible`;
  $('#bulk-action-bar').hidden = !selected.length;
  $('#bulk-publish').disabled = !eligibleCount;
  $('#bulk-publish').title = eligibleCount
    ? `Publish ${eligibleCount} verified and approved stories`
    : 'Select verified and approved stories to publish';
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
  $('#security-title').textContent = unlocked ? 'Dashboard is unlocked' : 'Dashboard is locked';
  $('#security-copy').textContent = unlocked
    ? `${user.email} · ${user.role.replaceAll('_', ' ')}`
    : 'Sign in to review and publish stories.';
  $('#security-state').textContent = unlocked ? 'Secure session' : 'Locked';
  const lockButton = $('#dashboard-lock');
  lockButton.hidden = !unlocked;
  lockButton.innerHTML = `${icon('lock-keyhole')} Lock dashboard`;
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
    toast('Select verified and approved stories to publish.');
    return;
  }
  const confirmed = await showActionConfirmation({
    title: deleting ? 'Delete selected stories?' : 'Publish all selected stories?',
    message: deleting
      ? `${ids.length} stories will be permanently deleted. This action cannot be undone.`
      : 'Are you sure you want to publish all selected stories?',
    confirmLabel: deleting ? 'Delete stories' : 'Publish stories',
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
  $('#bulk-progress-label').textContent = deleting ? 'Deleting stories…' : 'Publishing stories…';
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
          results.push(...batch.map(id => ({ id, status: 'FAILED', error: adminError(result?.error, 'The request could not be completed.') })));
        } else if (!Array.isArray(result?.results)) {
          results.push(...batch.map(id => ({ id, status: 'FAILED', error: 'The server returned an invalid result. Check the story status and try again.' })));
        } else {
          const batchResults = new Map(result.results
            .filter(item => item && typeof item.id === 'string' && batch.includes(item.id))
            .map(item => [item.id, item]));
          const successStatus = deleting ? 'DELETED' : 'PUBLISHED';
          for (const id of batch) {
            const item = batchResults.get(id);
            results.push(item && (item.status === 'FAILED' || item.status === successStatus)
              ? item
              : { id, status: 'FAILED', error: 'The server returned an incomplete result. Check the story status and try again.' });
          }
        }
      } catch {
        results.push(...batch.map(id => ({ id, status: 'FAILED', error: 'Network error. Check the story status and try again.' })));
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
    toast(failedCount ? `${successCount} completed · ${failedCount} failed.` : deleting ? `${successCount} stories deleted.` : `${successCount} stories published.`);
    try { await load(); }
    catch { toast('The action completed, but the inbox could not refresh.'); }
    showBulkActionResults(results, previousSelection, successCount, failedCount);
  } catch (error) {
    toast(adminError(error.message, 'The bulk action could not be completed.'));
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
  $('#bulk-results-summary').textContent = `${successCount} successful · ${failedCount} failed`;
  const failures = results.filter(result => result.status === 'FAILED');
  $('#bulk-results-list').innerHTML = failures.length
    ? failures.map(result => `<li class="failure"><strong>${escapeHtml(selected.get(result.id)?.title || result.id)}</strong><span>${escapeHtml(adminError(result.error, 'The action could not be completed.'))}</span></li>`).join('')
    : '<li class="success">The action completed for every selected story.</li>';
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
  $('#selection-scan-label').textContent = 'Checking every page for stories eligible to publish…';
  const eligible = new Map();
  try {
    const pageSize = 100;
    let total = 0;
    let scanned = 0;
    for (let page = 1; page === 1 || scanned < total; page++) {
      const response = await fetch(`/api/articles?page=${page}&limit=${pageSize}&status=APPROVED`);
      const result = await response.json();
      if (!response.ok) throw new Error(adminError(result.error, 'The story list could not be loaded.'));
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
      $('#selection-scan-label').textContent = `Checked ${scanned} of ${total} stories`;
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
    toast(`${eligible.size} verified and approved stories selected.`);
  } catch (error) {
    toast(adminError(error.message, 'Eligible stories could not be selected.'));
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
  select.innerHTML = values.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(displayLabel(value))}</option>`).join('');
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
    ? 'Needs verification: ' + draft.needsVerification.join(' · ')
    : 'The model did not list extra facts. Check every detail against the original source.';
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
    toast(adminError(data.error, 'The AI draft could not be saved.'));
    return false;
  }
  if (!quiet) toast('AI draft saved. It has not been published.');
  return true;
}

async function openAiDraft(articleId) {
  let response = await fetch(`/api/articles/${articleId}/ai-draft`);
  if (response.status === 404) response = await fetch(`/api/ai/draft/${articleId}`, { method: 'POST' });
  const data = await response.json();
  if (!response.ok) {
    const retry = data.retryAfter ? ` Try again in ${data.retryAfter} seconds.` : '';
    throw new Error(adminError(data.error, 'The AI draft could not be created.') + retry);
  }
  showAiDraft(data);
}

function renderSources(sources, config) {
  const active = sources.filter(source => source.status === 'ACTIVE').length;
  const blocked = sources.filter(source => source.status === 'BLOCKED').length;
  $('#scraper-source-total').textContent = String(sources.length);
  $('#scraper-source-active').textContent = String(active);
  $('#scraper-source-articles').textContent = String(sources.reduce((total, source) => total + (Number(source.discoveredCount) || 0), 0));
  $('#source-count').innerHTML = `${[active > 0, config.integrations.ai, config.integrations.facebook, config.integrations.instagram, config.integrations.cloudinary].filter(Boolean).length}<span class="unit"> / 5</span>`;
  $('#rss-status').textContent = active ? `${active} active · ${blocked} blocked` : blocked ? `${blocked} blocked` : 'No active feeds';
  $('#rss-status').classList.toggle('off', !active);
  $('#ai-status').textContent = config.integrations.ai ? 'Connected' : 'Not configured';
  $('#ai-status').classList.toggle('off', !config.integrations.ai);
  $('#cloud-status').textContent = config.integrations.cloudinary ? 'Connected' : 'Not configured';
  $('#cloud-status').classList.toggle('off', !config.integrations.cloudinary);
  $('#meta-status').textContent = config.integrations.facebook || config.integrations.instagram ? 'Connected' : 'Not configured';
  $('#meta-status').classList.toggle('off', !config.integrations.facebook && !config.integrations.instagram);
  $('#locations').innerHTML = config.locations.map(location => `<span>${escapeHtml(displayLabel(location))}</span>`).join('');
  const statusLabels = { ACTIVE: 'Active', DISABLED: 'Disabled', FAILED: 'Failed', BLOCKED: 'Blocked', UNVERIFIED: 'Not checked' };
  $('#source-list').innerHTML = sources.length ? sources.map(source => {
    const status = source.status || (source.enabled ? 'UNVERIFIED' : 'DISABLED');
    const statusClass = status === 'ACTIVE' ? '' : status === 'BLOCKED' ? 'blocked' : status === 'FAILED' ? 'failed' : 'off';
    const lastErrorCode = source.lastErrorCode ? ` · ${escapeHtml(source.lastErrorCode)}` : '';
    const safeError = source.lastError ? adminError(source.lastError, 'The last feed check failed. Open the publisher feed and review its access policy.') : '';
    return `<div class="source-list-row source-managed"><div class="source-managed-main"><span class="source-title">${escapeHtml(source.name)}</span><small>${escapeHtml(displayLabel(source.category))} · ${escapeHtml(displayLabel(source.region))}</small><small>Last success: ${formatDate(source.lastSuccess)} · Last checked: ${formatDate(source.lastFetched)} · Articles found: ${Number(source.discoveredCount) || 0}</small>${safeError ? `<small class="source-error">Last error${lastErrorCode}: ${escapeHtml(safeError)}</small>` : ''}</div><span class="status-pill ${statusClass}">${statusLabels[status] || 'Not checked'}</span><div class="source-buttons"><button class="mini-btn" data-source-action="test" data-source-id="${escapeHtml(source.id)}">${icon('refresh-cw')} Check</button><button class="mini-btn" data-source-action="edit" data-source-id="${escapeHtml(source.id)}">${icon('pencil')} Edit</button><button class="mini-btn" data-source-action="toggle" data-enabled="${source.enabled}" data-source-id="${escapeHtml(source.id)}">${icon(source.enabled ? 'x-circle' : 'check-circle')} ${source.enabled ? 'Disable' : 'Enable'}</button><button class="mini-btn delete-btn" data-source-action="delete" data-source-id="${escapeHtml(source.id)}">${icon('trash-2')} Delete</button></div></div>`;
  }).join('') : `<div class="empty source-empty"><span class="empty-icon">${icon('rss', 22)}</span><strong>No RSS feeds added</strong><span>Check a real, accessible RSS or Atom feed before adding it.</span></div>`;
}

function renderAutomation(automation) {
  const ready = automation.schedulerReady;
  const enabled = automation.enabled;
  const state = $('#automation-state');
  state.textContent = !ready ? 'Token not configured' : enabled ? 'Active' : 'Paused';
  state.classList.toggle('off', !ready || !enabled);
  $('#automation-info').textContent = `${automation.interval} · Last run ${formatDate(automation.lastRunAt)} · ${automation.jobs.length} recent jobs`;
  const button = $('#automation-toggle');
  button.disabled = !ready;
  button.innerHTML = `${icon(enabled ? 'pause' : 'play')} ${enabled ? 'Pause discovery' : 'Start discovery'}`;
  $('#automation-jobs').innerHTML = automation.jobs.length ? automation.jobs.slice(0, 4).map(job => `<div class="automation-job"><span>${formatDate(job.startedAt || job.createdAt)}</span><b>${escapeHtml(job.state)} · ${Number(job.added) || 0} new</b></div>`).join('') : '<div class="automation-job"><span>No runs yet</span><b>—</b></div>';
}

function renderUrlImportHistory(items) {
  const history = $('#url-import-history');
  if (!history) return;
  const labels = { PREVIEW_READY: 'Preview ready', SAVING: 'Saving', IMPORTED: 'Imported · review required', FAILED: 'Failed', DUPLICATE: 'Possible duplicate' };
  if (!items?.length) { history.innerHTML = '<div class="empty">No URL imports yet.</div>'; return; }
  history.innerHTML = items.map(item => {
    const status = labels[item.status] || 'Unknown status';
    const stateClass = item.status === 'IMPORTED' ? 'approved' : item.status === 'FAILED' || item.status === 'DUPLICATE' ? 'failed' : 'off';
    const detail = item.errorMessage || (item.status === 'DUPLICATE' ? `Matches: ${item.duplicateTitle || 'an existing article'}` : item.sourceUrl || item.adminEmail);
    return `<div class="url-import-history-row"><div class="url-import-history-copy"><b>${escapeHtml(item.title || item.sourceName || item.sourceUrl || 'URL import')}</b><small>${escapeHtml(detail || 'Source details unavailable')}</small><small>${escapeHtml(formatDate(item.importedAt || item.createdAt))} · ${escapeHtml(item.adminEmail || 'Newsroom admin')}</small></div><span class="status-pill ${stateClass}">${escapeHtml(status)}</span></div>`;
  }).join('');
}

async function loadUrlImportHistory() {
  const history = $('#url-import-history');
  if (!history) return;
  try {
    const response = await fetch('/api/url-imports/history?limit=20');
    if (!response.ok) throw new Error('Import history unavailable');
    const result = await response.json();
    renderUrlImportHistory(result.items || []);
  } catch { history.innerHTML = '<div class="url-import-error">Import history could not be loaded. Use Refresh to try again.</div>'; }
}

function showUrlImportPreview(data) {
  urlImportId = data.importId;
  $('#url-import-source').replaceChildren();
  const rows = [
    ['Publisher', data.source.name || 'Original publisher'],
    ['Author', data.source.author || 'Not listed by publisher'],
    ['Published', data.source.publishedAt ? formatDate(data.source.publishedAt) : 'Date not listed'],
    ['Source link', data.source.url],
    ...(data.imageCandidate ? [['Image candidate', data.imageCandidate]] : [])
  ];
  for (const [label, value] of rows) {
    const row = document.createElement('div');
    const name = document.createElement('b');
    name.textContent = label;
    const detail = document.createElement('span');
    detail.textContent = value;
    row.append(name, detail);
    if (label === 'Image candidate') {
      const useButton = document.createElement('button');
      useButton.type = 'button';
      useButton.className = 'mini-btn';
      useButton.textContent = 'Use candidate';
      useButton.addEventListener('click', () => { $('#url-import-image').value = data.imageCandidate; });
      row.append(useButton);
    }
    $('#url-import-source').append(row);
  }
  if (data.imageCandidate) {
    const note = document.createElement('p');
    note.textContent = 'Publisher images are not copied automatically. Confirm usage rights below before saving one.';
    $('#url-import-source').append(note);
  }
  const draft = data.draft;
  $('#url-import-title').value = draft.headline || '';
  $('#url-import-summary').value = draft.summary || '';
  $('#url-import-body').value = draft.body || '';
  populateSelect($('#url-import-category'), appConfig.categories, draft.category);
  populateSelect($('#url-import-location'), [...new Set([...appConfig.locations, ...(appConfig.articleLocations || [])])], draft.location);
  $('#url-import-seo-title').value = draft.seoTitle || '';
  $('#url-import-seo-description').value = draft.seoDescription || '';
  $('#url-import-verification').value = (draft.needsVerification || []).join('\n');
  const possibleDuplicates = Array.isArray(data.possibleDuplicates) ? data.possibleDuplicates : [];
  const duplicateBox = $('#url-import-duplicates');
  duplicateBox.hidden = !possibleDuplicates.length;
  duplicateBox.replaceChildren();
  if (possibleDuplicates.length) {
    const heading = document.createElement('b');
    heading.textContent = 'Gemini found possible matching stories. Compare them with the original source before saving:';
    duplicateBox.append(heading);
    for (const candidate of possibleDuplicates) {
      const line = document.createElement('p');
      line.textContent = candidate.title;
      duplicateBox.append(line);
    }
  }
  $('#url-import-duplicate-ack-wrap').hidden = !possibleDuplicates.length;
  $('#url-import-duplicate-ack').checked = false;
  $('#url-import-image').value = '';
  $('#url-import-image-authorized').checked = false;
  $('#url-import-dialog').showModal();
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
  $('#auth-title').textContent = isSetup ? 'Create the first admin' : 'Editor sign in';
  $('#auth-copy').textContent = isSetup ? 'This account will be the newsroom super admin.' : 'Sign in to open the newsroom dashboard.';
  $('#auth-submit').innerHTML = `${icon(isSetup ? 'user-plus' : 'lock-keyhole')} ${isSetup ? 'Create admin account' : 'Sign in'}`;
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
    const canImportByUrl = Boolean(config.integrations?.urlImport) && ['SUPER_ADMIN', 'ADMIN'].includes(user.role);
    $('#url-import-panel').hidden = !canImportByUrl;
    if (canImportByUrl) {
      $('#url-import-ai-status').textContent = config.integrations.ai ? 'Gemini ready' : 'Gemini not configured';
      $('#url-import-ai-status').classList.toggle('off', !config.integrations.ai);
      await loadUrlImportHistory();
    }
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
      $('#source-count').innerHTML = '<span class="unit">Super admin only</span>';
      $('#rss-status').textContent = 'Super admin only';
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
  $('#source-editor-title').innerHTML = `${icon('pencil')} Edit RSS source`;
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

$('#today').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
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
  if (!response.ok) { $('#auth-error').textContent = adminError(data.error, 'Sign in failed. Check your details and try again.'); return; }
  $('#auth-screen').hidden = true;
  $('#auth-error').textContent = '';
  currentUser = data.user;
  isSuperAdmin = data.user.role === 'SUPER_ADMIN';
  renderSecurityState(data.user);
  await load();
});

$('#new-story').onclick = () => $('#story-dialog').showModal();
$('#refresh').onclick = () => load().catch(() => toast('The dashboard could not be refreshed.'));
$('#retry-dashboard').addEventListener('click', () => load().catch(() => toast('The dashboard could not be loaded.')));

$('#url-import-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('#url-import-submit');
  const selection = $('#url-import-selection');
  const selectedItemUrl = !selection.hidden ? $('#url-import-item').value : '';
  const url = $('#url-import-input').value.trim();
  const message = $('#url-import-message');
  button.disabled = true;
  button.innerHTML = `${icon('clock')} Checking source and creating draft…`;
  message.className = 'url-import-message';
  message.textContent = 'Checking the publisher policy and article metadata. This can take a moment.';
  try {
    const response = await fetch('/api/url-imports/preview', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url, ...(selectedItemUrl ? { selectedItemUrl } : {}) })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(adminError(data.error, data.code === 'DUPLICATE' ? 'This may be a duplicate. Check the existing story.' : 'The article could not be imported.'));
    if (data.needsSelection) {
      $('#url-import-item').innerHTML = data.items.map(item => `<option value="${escapeHtml(item.url)}">${escapeHtml(item.title)}${item.publishedAt ? ` · ${escapeHtml(formatDate(item.publishedAt))}` : ''}</option>`).join('');
      $('#url-import-feed-title').textContent = `Feed: ${data.feedTitle}. Choose one story to continue.`;
      selection.hidden = false;
      button.innerHTML = `${icon('external-link')} Create selected story preview`;
      message.textContent = `${data.items.length} feed stories found. Choose a story and continue.`;
      await loadUrlImportHistory();
      return;
    }
    selection.hidden = true;
    message.textContent = '';
    showUrlImportPreview(data);
    await loadUrlImportHistory();
  } catch (error) {
    message.className = 'url-import-message url-import-error';
    message.textContent = error.message || 'The article could not be imported.';
    await loadUrlImportHistory();
  } finally {
    button.disabled = false;
    if (selection.hidden) button.innerHTML = `${icon('external-link')} Import news`;
  }
});

$('#url-import-input').addEventListener('input', () => {
  $('#url-import-selection').hidden = true;
  $('#url-import-message').textContent = '';
});
$('#url-import-refresh').addEventListener('click', () => loadUrlImportHistory());
$('#url-import-close').addEventListener('click', () => $('#url-import-dialog').close());
$('#url-import-cancel').addEventListener('click', () => $('#url-import-dialog').close());
$('#url-import-review-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!urlImportId) return;
  const button = $('#url-import-save');
  button.disabled = true;
  button.textContent = 'Saving for review…';
  const draft = {
    headline: $('#url-import-title').value,
    summary: $('#url-import-summary').value,
    body: $('#url-import-body').value,
    category: $('#url-import-category').value,
    location: $('#url-import-location').value,
    seoTitle: $('#url-import-seo-title').value,
    seoDescription: $('#url-import-seo-description').value,
    needsVerification: $('#url-import-verification').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
  };
  try {
    const response = await fetch(`/api/url-imports/${encodeURIComponent(urlImportId)}/confirm`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ draft, imageUrl: $('#url-import-image').value.trim(), imageAuthorized: $('#url-import-image-authorized').checked, acknowledgePossibleDuplicates: $('#url-import-duplicate-ack').checked })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(adminError(data.error, 'The story could not be saved for review.'));
    $('#url-import-dialog').close();
    urlImportId = '';
    $('#url-import-form').reset();
    $('#url-import-selection').hidden = true;
    $('#url-import-message').textContent = '';
    toast('Imported story saved in PENDING_REVIEW.');
    await Promise.all([load(), loadUrlImportHistory()]);
  } catch (error) {
    toast(error.message || 'The story could not be saved for review.');
    await loadUrlImportHistory();
  } finally {
    button.disabled = false;
    button.innerHTML = `${icon('send')} Save for review`;
  }
});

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
  } catch { toast('More stories could not be loaded.'); }
  finally { button.disabled = false; }
});

$('#story-form').addEventListener('submit', async event => {
  if (event.submitter?.value === 'cancel') return;
  event.preventDefault();
  const raw = new FormData(event.currentTarget);
  const form = Object.fromEntries(raw);
  const file = raw.get('image');
  let featuredImage = safeImageUrl(form.featuredImage);
  if (form.featuredImage && !featuredImage) { toast('Enter a valid public HTTP(S) URL for the feature image.'); return; }
  if (file?.size) {
    if (!file.type.startsWith('image/') || file.size > 8 * 1024 * 1024) { toast('Choose an image file up to 8 MB.'); return; }
    try { featuredImage = await uploadImageToCloudinary(file); }
    catch (error) { toast(adminError(error.message, 'Cloudinary upload failed.')); return; }
  }
  form.featuredImage = featuredImage;
  delete form.image;
  try {
    const response = await fetch('/api/articles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) });
    const data = await response.json();
    if (!response.ok) { toast(adminError(data.error, 'The story could not be saved.')); return; }
    event.currentTarget.reset();
    $('#story-dialog').close();
    toast('Story sent for review. An admin must verify and approve it before publication.');
    await load();
  } catch (error) {
    toast(adminError(error.message, 'A network error occurred while saving the story.'));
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
    button.innerHTML = `${icon('sparkles')} Creating AI draft…`;
    try { await openAiDraft(button.dataset.id); }
    catch (error) { toast(adminError(error.message, 'The AI draft could not be created.')); }
    finally {
      button.disabled = false;
      button.innerHTML = `${icon('sparkles')} AI draft`;
    }
    return;
  }
  let response;
  if (button.dataset.action === 'delete') {
    if (!await showActionConfirmation({
      title: 'Delete this story?', message: 'This story will be permanently removed from the newsroom. This action cannot be undone.',
      confirmLabel: 'Delete story', danger: true, iconName: 'trash-2'
    })) return;
    button.disabled = true;
    button.classList.add('is-loading');
    try { response = await fetch(`/api/articles/${button.dataset.id}`, { method: 'DELETE' }); }
    catch { toast('A network error occurred while deleting the story.'); return; }
    finally { button.disabled = false; button.classList.remove('is-loading'); }
  } else {
    if (button.dataset.action === 'SENSITIVE_VERIFIED' && !await showActionConfirmation({
      title: 'Confirm the sensitive story?', message: 'Check the original source and sensitive claims again before continuing.',
      confirmLabel: 'Record extra verification', iconName: 'shield-check'
    })) return;
    if (button.dataset.action === 'PUBLISHED' && !await showActionConfirmation({
      title: 'Publish this story?', message: 'This story will appear on the public website. Confirm the original source and human verification.',
      confirmLabel: 'Publish now', iconName: 'send'
    })) return;
    button.disabled = true;
    button.classList.add('is-loading');
    try {
      response = await fetch(`/api/articles/${button.dataset.id}/status`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: button.dataset.action })
      });
    } catch { toast('A network error occurred while completing the action.'); return; }
    finally { button.disabled = false; button.classList.remove('is-loading'); }
  }
  const data = response.status === 204 ? {} : await response.json();
  if (!response.ok) { toast(adminError(data.error, 'The action could not be completed.')); return; }
  const labels = { VERIFIED: 'verified', APPROVED: 'approved', PUBLISHED: 'published', REJECTED: 'rejected' };
  toast(button.dataset.action === 'delete' ? 'Story deleted.' : `Story ${labels[button.dataset.action] || 'updated'}.`);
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
      throw new Error(adminError(result.error, 'The dashboard could not be locked.'));
    }
    currentUser = null;
    isSuperAdmin = false;
    clearStorySelection();
    renderSecurityState(null);
    $('#auth-title').textContent = 'Editor sign in';
    $('#auth-copy').textContent = 'Sign in to unlock the newsroom dashboard.';
    $('#auth-screen').hidden = false;
    $('#auth-form [name=password]').value = '';
    $('#auth-form [name=email]').focus();
    toast('Session locked.');
  } catch (error) {
    toast(adminError(error.message, 'The dashboard could not be locked.'));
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
  if (form.elements.featuredImage.value && !featuredImage) { toast('Enter a valid public HTTP(S) URL for the feature image.'); return; }
  if (file?.size) {
    if (!file.type.startsWith('image/') || file.size > 8 * 1024 * 1024) { toast('Choose an image file up to 8 MB.'); return; }
    try { featuredImage = await uploadImageToCloudinary(file); }
    catch (error) { toast(adminError(error.message, 'Cloudinary upload failed.')); return; }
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
  if (!response.ok) { toast(adminError(data.error, 'The story could not be updated.')); return; }
  $('#edit-story-dialog').close();
  toast('Story updated.');
  await load();
});
$('#edit-story-cancel').onclick = () => $('#edit-story-dialog').close();
$('#edit-story-cancel-footer').onclick = () => $('#edit-story-dialog').close();

$('#ai-save').addEventListener('click', () => saveAiDraft().catch(() => toast('The AI draft could not be saved.')));
$('#ai-draft-form').addEventListener('submit', event => event.preventDefault());
$('#ai-close').onclick = () => $('#ai-dialog').close();
$('#ai-approve').addEventListener('click', async () => {
  const form = $('#ai-draft-form');
  if (!form.reportValidity()) return;
  if (!confirm('Check the source and AI draft, then approve it? This will not publish the story. Publishing is a separate action.')) return;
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
    if (!response.ok) { toast(adminError(data.error, 'The AI draft could not be approved.')); return; }
    $('#ai-dialog').close();
    toast('Draft approved. It is ready for a separate publishing action.');
    await load();
  } catch (error) {
    toast(adminError(error.message, 'A service error occurred while approving the AI draft.'));
  } finally {
    button.disabled = false;
  }
});
$('#ai-reject').addEventListener('click', async () => {
  const form = $('#ai-draft-form');
  if (!confirm('Reject this AI draft? The original story will not be published.')) return;
  const button = $('#ai-reject');
  button.disabled = true;
  try {
    const response = await fetch(`/api/ai/drafts/${form.dataset.id}/status`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'REJECTED' })
    });
    const data = await response.json();
    if (!response.ok) { toast(adminError(data.error, 'The AI draft could not be rejected.')); return; }
    $('#ai-dialog').close();
    toast('AI draft rejected.');
    await load();
  } catch (error) {
    toast(adminError(error.message, 'A service error occurred while rejecting the AI draft.'));
  } finally {
    button.disabled = false;
  }
});

$('#ingest').onclick = async () => {
  const button = $('#ingest');
  button.disabled = true;
  button.innerHTML = `${icon('refresh-cw')} Checking RSS feeds…`;
  try {
    const response = await fetch('/api/ingest', { method: 'POST' });
    const data = await response.json();
    if (response.ok) {
      const detail = `${data.added || 0} new stories found · ${data.duplicates || 0} duplicates skipped`;
      const rejected = Number(data.rejected) || 0;
      const sourceError = Array.isArray(data.errors) && data.errors[0]?.message;
      toast(rejected ? `${detail} · ${rejected} stale, undated or irrelevant items skipped` : sourceError ? `${detail} · ${adminError(sourceError, 'One RSS source could not be checked.')}` : detail);
    } else {
      toast(adminError(data.error, 'RSS feed checks did not complete.'));
    }
    await load();
  } catch { toast('RSS feed checks did not complete.'); }
  finally { button.disabled = false; button.innerHTML = `${icon('refresh-cw')} Check RSS feeds`; }
};

$('#source-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = { name: form.elements.name.value, url: form.elements.url.value, category: form.elements.category.value, region: form.elements.region.value, enabled: form.elements.enabled.checked };
  const id = form.elements.id.value;
  const response = await fetch(id ? `/api/sources/${id}` : '/api/sources', { method: id ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(values) });
  const data = response.status === 204 ? {} : await response.json();
  if (!response.ok) { toast(adminError(data.error, 'The RSS feed could not be saved.')); return; }
  form.reset();
  form.elements.id.value = '';
  form.elements.enabled.checked = false;
  $('#source-editor-title').innerHTML = `${icon('plus')} Add RSS source`;
  $('#source-editor').open = false;
  toast(id ? 'RSS source updated.' : `Feed checked and saved · ${data.testedItems ?? 'validated'} items`);
  await load();
});

$('#source-cancel').onclick = () => {
  const form = $('#source-form');
  form.reset();
  form.elements.id.value = '';
  form.elements.enabled.checked = false;
  $('#source-editor-title').innerHTML = `${icon('plus')} Add RSS source`;
  $('#source-editor').open = false;
};

$('#source-list').addEventListener('click', async event => {
  const button = event.target.closest('[data-source-action]');
  if (!button) return;
  const source = await fetch('/api/sources').then(response => response.ok ? response.json() : []);
  const current = source.find(item => item.id === button.dataset.sourceId);
  if (!current) { toast('RSS source not found.'); return; }
  const action = button.dataset.sourceAction;
  if (action === 'edit') { beginSourceEdit(current); return; }
  if (action === 'delete') {
    if (!confirm('Delete this RSS source? Stories already discovered from it will be kept.')) return;
    const response = await fetch(`/api/sources/${current.id}`, { method: 'DELETE' });
    if (!response.ok) { toast('The RSS source could not be deleted.'); return; }
    toast('RSS source deleted.');
    await load();
    return;
  }
  if (action === 'toggle') {
    const response = await fetch(`/api/sources/${current.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: !current.enabled }) });
    const data = response.status === 204 ? {} : await response.json();
    if (!response.ok) { toast(adminError(data.error, 'The RSS source status could not be changed.')); return; }
    toast(current.enabled ? 'RSS source disabled.' : 'Feed checked and enabled.');
    await load();
    return;
  }
  if (action === 'test') {
    button.disabled = true;
    const response = await fetch(`/api/sources/${current.id}/test`, { method: 'POST' });
    const data = await response.json();
    toast(response.ok ? `Feed is available · ${data.itemCount} items` : adminError(data.error, 'The feed check failed.'));
    await load();
  }
});

$('#automation-toggle').onclick = async () => {
  const enabled = $('#automation-state').textContent !== 'Active';
  const response = await fetch('/api/automation/control', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) });
  const data = await response.json();
  if (!response.ok) { toast(adminError(data.error, 'The discovery schedule could not be changed.')); return; }
  toast(enabled ? 'Scheduled discovery started.' : 'Scheduled discovery paused.');
  await load();
};

showAuth().then(user => user && load()).catch(() => {
  $('#dashboard-load-error').hidden = false;
  toast('Could not connect to the server. Check your connection and try again.');
});
