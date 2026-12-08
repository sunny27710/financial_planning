import { detectRoomItems } from './room-detector.js';

const form = document.getElementById('inventoryForm');
const submit = form.querySelector('button');
const feedback = document.getElementById('inventoryStatus');
const message = document.getElementById('inventoryMessage');
const table = document.getElementById('inventoryTable');
const rows = document.getElementById('inventoryRows');
const deleteStatus = document.getElementById('deleteStatus');
const deleteDialog = document.getElementById('deleteDialog');
const deletePrompt = document.getElementById('deletePrompt');
const deleteForm = document.getElementById('deleteForm');
const deleteError = document.getElementById('deleteError');
const cancelDelete = document.getElementById('cancelDelete');
const confirmDelete = deleteForm.querySelector('[type="submit"]');
const takePhoto = document.getElementById('takePhoto');
const choosePhoto = document.getElementById('choosePhoto');
const scanPhoto = document.getElementById('scanPhoto');
const cameraPhoto = document.getElementById('cameraPhoto');
const roomPhoto = document.getElementById('roomPhoto');
const photoStatus = document.getElementById('photoStatus');
const photoReview = document.getElementById('photoReview');
const photoPreview = document.getElementById('photoPreview');
const photoResults = document.getElementById('photoResults');
const photoItems = document.getElementById('photoItems');
let photoUrl;
let selectedItem;
const itemRows = new Map();
let refreshing = false;
let saving = false;
let revision = 0;

async function inventoryFetch(url, options) {
  const response = await fetch(url, options);
  if (response.status === 401) {
    location.replace('/inventory.html');
    throw new Error('Your session has expired.');
  }
  return response;
}

function setPhotoStatus(text, error = false) {
  photoStatus.textContent = text;
  photoStatus.className = `inventory-feedback ${error ? 'down' : 'muted'}`;
}

async function selectPhoto(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;

  scanPhoto.disabled = true;
  photoReview.hidden = true;
  photoResults.hidden = true;
  photoItems.replaceChildren();
  setPhotoStatus('Opening photo…');
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  const url = URL.createObjectURL(file);
  photoUrl = url;
  photoPreview.src = url;
  try {
    await photoPreview.decode();
    if (url !== photoUrl) return;
    photoReview.hidden = false;
    scanPhoto.disabled = false;
    setPhotoStatus('');
  } catch {
    if (url !== photoUrl) return;
    photoPreview.removeAttribute('src');
    URL.revokeObjectURL(url);
    photoUrl = undefined;
    setPhotoStatus('Could not open this photo. Try a JPEG, PNG, or WebP image.', true);
  }
}

function showSuggestions(items) {
  for (const { name, quantity } of items) {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${name} × ${quantity}`;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn small';
    button.textContent = 'Use item';
    button.setAttribute('aria-label', `Use ${name}`);
    button.addEventListener('click', () => {
      form.elements.namedItem('name').value = name;
      form.elements.namedItem('quantity').value = quantity;
      form.elements.namedItem('name').focus();
    });
    row.append(label, button);
    photoItems.append(row);
  }
  photoResults.hidden = items.length === 0;
}

takePhoto.addEventListener('click', () => cameraPhoto.click());
choosePhoto.addEventListener('click', () => roomPhoto.click());
cameraPhoto.addEventListener('change', selectPhoto);
roomPhoto.addEventListener('change', selectPhoto);
scanPhoto.addEventListener('click', async () => {
  for (const button of [takePhoto, choosePhoto, scanPhoto]) button.disabled = true;
  photoResults.hidden = true;
  photoItems.replaceChildren();
  setPhotoStatus('Finding items… The first scan downloads the detection model.');
  try {
    const items = await detectRoomItems(photoPreview);
    showSuggestions(items);
    setPhotoStatus(items.length ? 'Scan complete.' : 'No items found. Try another photo with a clearer view.');
  } catch {
    setPhotoStatus('Could not scan this photo. Check your internet connection and try again.', true);
  } finally {
    for (const button of [takePhoto, choosePhoto, scanPhoto]) button.disabled = false;
  }
});

function showItem(item) {
  const row = rows.insertRow(0);
  itemRows.set(item.id, row);
  row.insertCell().textContent = item.name;
  row.insertCell().textContent = item.quantity;
  row.insertCell().textContent = item.location || '—';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn small inventory-delete';
  button.textContent = 'Delete';
  button.setAttribute('aria-label', `Delete ${item.name}`);
  button.addEventListener('click', () => {
    selectedItem = { item, row };
    deleteStatus.textContent = '';
    deleteError.textContent = '';
    deletePrompt.textContent = `Remove “${item.name}” from the household inventory?`;
    deleteDialog.showModal();
  });
  row.insertCell().append(button);
}

function updateInventoryVisibility() {
  table.hidden = itemRows.size === 0;
  message.hidden = !table.hidden;
}

cancelDelete.addEventListener('click', () => deleteDialog.close());
deleteDialog.addEventListener('cancel', (event) => {
  if (confirmDelete.disabled) event.preventDefault();
});

deleteForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (confirmDelete.disabled) return;
  const { item, row } = selectedItem;
  revision++;
  confirmDelete.disabled = cancelDelete.disabled = true;
  confirmDelete.textContent = 'Deleting…';
  deleteError.textContent = '';
  try {
    const response = await inventoryFetch(`/api/inventory/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
    if (!response.ok && response.status !== 404) {
      deleteError.textContent = 'Could not delete the item. Try again.';
      return;
    }

    const adjacentRow = row.nextElementSibling || row.previousElementSibling;
    deleteDialog.close();
    row.remove();
    itemRows.delete(item.id);
    updateInventoryVisibility();
    deleteStatus.textContent = response.status === 404
      ? `“${item.name}” is no longer in the inventory.`
      : `Deleted “${item.name}”.`;
    (adjacentRow?.querySelector('button') || document.getElementById('itemsTitle')).focus();
  } catch {
    deleteError.textContent = 'Could not confirm the deletion. Try again or reload the inventory.';
  } finally {
    confirmDelete.disabled = cancelDelete.disabled = false;
    confirmDelete.textContent = 'Delete item';
    if (deleteDialog.open) confirmDelete.focus();
  }
});

async function refreshInventory() {
  if (document.hidden || refreshing || saving || deleteDialog.open) return;
  refreshing = true;
  const refreshRevision = revision;
  try {
    const response = await inventoryFetch('/api/inventory');
    if (!response.ok) throw new Error();
    const items = await response.json();
    if (refreshRevision !== revision || deleteDialog.open) return;

    const ids = new Set(items.map(({ id }) => id));
    for (const [id, row] of itemRows) {
      if (ids.has(id)) continue;
      const hadFocus = row.contains(document.activeElement);
      row.remove();
      itemRows.delete(id);
      if (hadFocus) document.getElementById('itemsTitle').focus();
    }
    for (const item of items) {
      if (!itemRows.has(item.id)) showItem(item);
    }
    if (submit.disabled) message.textContent = 'No items yet. Add your first item above.';
    updateInventoryVisibility();
    submit.disabled = false;
  } catch {
    if (submit.disabled && !saving) message.textContent = 'Could not load your inventory. Retrying…';
  } finally {
    refreshing = false;
  }
}

export function loadInventory() {
  refreshInventory();
  setInterval(refreshInventory, 5000);
  document.addEventListener('visibilitychange', refreshInventory);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  const data = new FormData(form);
  const item = {
    name: data.get('name'),
    quantity: Number(data.get('quantity')),
    location: data.get('location'),
  };

  revision++;
  saving = submit.disabled = true;
  feedback.className = 'inventory-feedback muted';
  feedback.textContent = 'Saving…';
  try {
    const response = await inventoryFetch('/api/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(item),
    });
    const result = await response.json();
    if (!response.ok) {
      feedback.className = 'inventory-feedback down';
      feedback.textContent = result.error;
      return;
    }
    showItem(result);
    updateInventoryVisibility();
    form.reset();
    form.elements.namedItem('name').focus();
    feedback.className = 'inventory-feedback up';
    feedback.textContent = 'Item added.';
  } catch {
    feedback.className = 'inventory-feedback down';
    feedback.textContent = 'Could not confirm the save. Reload your inventory to check.';
  } finally {
    saving = submit.disabled = false;
  }
});
