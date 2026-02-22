const catalogBody = document.getElementById('catalogBody');
const cartList = document.getElementById('cartList');
const orderResult = document.getElementById('orderResult');
const supportResult = document.getElementById('supportResult');
const cart = new Map();

async function loadCatalog() {
  const q = document.getElementById('search').value;
  const supplier = document.getElementById('supplierFilter').value;
  const res = await fetch(`/api/catalog?q=${encodeURIComponent(q)}&supplier=${encodeURIComponent(supplier)}`);
  const items = await res.json();

  catalogBody.innerHTML = '';
  for (const item of items) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${item.name}</td>
      <td>${item.supplier}</td>
      <td>${item.final_price} ₽</td>
      <td>${item.stock}</td>
      <td><button data-id="${item.id}" ${item.stock === 0 ? 'disabled' : ''}>В корзину</button></td>
    `;
    tr.querySelector('button').addEventListener('click', () => {
      const existing = cart.get(item.id) || { ...item, quantity: 0 };
      if (existing.quantity < item.stock) {
        existing.quantity += 1;
      }
      cart.set(item.id, existing);
      renderCart();
    });
    catalogBody.appendChild(tr);
  }
}

function renderCart() {
  cartList.innerHTML = '';
  for (const item of cart.values()) {
    const li = document.createElement('li');
    li.textContent = `${item.name} — ${item.quantity} шт.`;
    cartList.appendChild(li);
  }
}

document.getElementById('refreshBtn').addEventListener('click', loadCatalog);
document.getElementById('orderForm').addEventListener('submit', async (e) => {
  e.preventDefault();

  const payload = {
    customerName: document.getElementById('customerName').value,
    customerPhone: document.getElementById('customerPhone').value,
    city: document.getElementById('city').value,
    address: document.getElementById('address').value,
    comment: document.getElementById('comment').value,
    items: [...cart.values()].map((item) => ({ productId: item.id, quantity: item.quantity }))
  };

  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  const data = await res.json();
  if (!res.ok) {
    orderResult.textContent = `Ошибка: ${data.error}`;
    return;
  }

  orderResult.textContent = `Заказ #${data.orderId} успешно создан`;
  cart.clear();
  renderCart();
  await loadCatalog();
});

document.getElementById('supportForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    customerName: document.getElementById('supportName').value,
    customerPhone: document.getElementById('supportPhone').value,
    message: document.getElementById('supportMessage').value
  };

  const res = await fetch('/api/support/requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  const data = await res.json();
  supportResult.textContent = res.ok ? `Обращение #${data.id} отправлено` : `Ошибка: ${data.error}`;
});

loadCatalog();
