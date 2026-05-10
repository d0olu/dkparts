let token = '';

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: token ? `Bearer ${token}` : '',
      ...(options.headers || {})
    }
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = { error: 'Не удалось декодировать ответ сервера' };
  }

  return { res, data };
}

async function loadDashboard() {
  const [overview, settings, orders, users, supportRequests] = await Promise.all([
    api('/api/admin/overview'),
    api('/api/admin/settings'),
    api('/api/admin/orders'),
    api('/api/admin/users'),
    api('/api/admin/support/requests')
  ]);

  if (overview.res.ok) {
    document.getElementById('overview').textContent = JSON.stringify(overview.data, null, 2);
  }

  if (settings.res.ok) {
    document.getElementById('markup').value = settings.data.markup_percent;
    document.getElementById('supportEmail').value = settings.data.support_email;
    document.getElementById('supportPhone').value = settings.data.support_phone;
  }

  if (orders.res.ok) {
    document.getElementById('orders').textContent = JSON.stringify(orders.data, null, 2);
  }

  if (users.res.ok) {
    document.getElementById('users').textContent = JSON.stringify(users.data, null, 2);
  }

  if (supportRequests.res.ok) {
    document.getElementById('supportRequests').textContent = JSON.stringify(supportRequests.data, null, 2);
  }
}

document.getElementById('loginBtn').addEventListener('click', async () => {
  const email = document.getElementById('email').value;
  const password = document.getElementById('password').value;
  const { res, data } = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password })
  });

  const status = document.getElementById('authStatus');
  if (!res.ok) {
    status.textContent = `Ошибка входа: ${data.error}`;
    return;
  }

  token = data.token;
  status.textContent = `Вход выполнен (${data.role})`;
  document.getElementById('dashboard').style.display = 'block';
  await loadDashboard();
});

document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
  const { res, data } = await api('/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({
      markupPercent: Number(document.getElementById('markup').value),
      supportEmail: document.getElementById('supportEmail').value,
      supportPhone: document.getElementById('supportPhone').value
    })
  });
  alert(res.ok ? 'Сохранено' : data.error);
  await loadDashboard();
});

document.getElementById('createUserBtn').addEventListener('click', async () => {
  const payload = {
    email: document.getElementById('newUserEmail').value,
    password: document.getElementById('newUserPassword').value,
    role: document.getElementById('newUserRole').value
  };

  const { res, data } = await api('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  alert(res.ok ? `Пользователь ${data.email} создан` : data.error);
  await loadDashboard();
});
