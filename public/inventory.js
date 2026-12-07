const form = document.getElementById('inventoryForm');
const submit = form.querySelector('button');
const feedback = document.getElementById('inventoryStatus');
const message = document.getElementById('inventoryMessage');
const table = document.getElementById('inventoryTable');
const rows = document.getElementById('inventoryRows');

function showItem(item) {
  const row = rows.insertRow(0);
  row.insertCell().textContent = item.name;
  row.insertCell().textContent = item.quantity;
  row.insertCell().textContent = item.location || '—';
  table.hidden = false;
  message.hidden = true;
}

async function loadInventory() {
  try {
    const response = await fetch('/api/inventory');
    if (!response.ok) throw new Error();
    const items = await response.json();
    message.textContent = 'No items yet. Add your first item above.';
    items.forEach(showItem);
    submit.disabled = false;
  } catch {
    message.textContent = 'Could not load your inventory. Reload the page to try again.';
  }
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

  submit.disabled = true;
  feedback.className = 'inventory-feedback muted';
  feedback.textContent = 'Saving…';
  try {
    const response = await fetch('/api/inventory', {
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
    form.reset();
    form.elements.namedItem('name').focus();
    feedback.className = 'inventory-feedback up';
    feedback.textContent = 'Item added.';
  } catch {
    feedback.className = 'inventory-feedback down';
    feedback.textContent = 'Could not confirm the save. Reload your inventory to check.';
  } finally {
    submit.disabled = false;
  }
});

loadInventory();
