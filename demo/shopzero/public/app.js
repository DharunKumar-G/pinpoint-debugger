const statusEl = document.querySelector('[data-testid="status"]');
const productsEl = document.getElementById('products');
const checkoutButton = document.querySelector('[data-testid="checkout-button"]');
let cartId;

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.dataset.state = isError ? 'error' : 'ok';
}

const money = (cents) => `$${(cents / 100).toFixed(2)}`;

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data;
}

function showCart(cart) {
  for (const input of productsEl.querySelectorAll('input')) {
    const item = cart.items.find((entry) => entry.productId === input.dataset.productId);
    input.value = String(item ? item.qty : 0);
  }
}

async function newCart() {
  ({ cartId } = await api('POST', '/api/cart'));
  showCart({ items: [] });
  setStatus(`Cart ${cartId} ready`);
}

function renderProduct(product) {
  const row = document.createElement('li');
  const label = document.createElement('span');
  label.textContent = `${product.name} · ${money(product.price)}`;

  const qty = document.createElement('input');
  qty.type = 'number';
  qty.min = '0';
  qty.value = '0';
  qty.dataset.productId = product.id;
  qty.dataset.testid = `qty-${product.id}`;
  qty.setAttribute('aria-label', `Quantity of ${product.name}`);
  qty.addEventListener('change', async () => {
    try {
      const cart = await api('PATCH', `/api/cart/${cartId}/items/${product.id}`, {
        qty: Number(qty.value),
      });
      showCart(cart);
      setStatus(`${product.name} quantity set to ${qty.value}`);
    } catch (error) {
      setStatus(`Could not change ${product.name}: ${error.message}`, true);
    }
  });

  const add = document.createElement('button');
  add.type = 'button';
  add.textContent = 'Add';
  add.dataset.testid = `add-${product.id}`;
  add.addEventListener('click', async () => {
    try {
      showCart(await api('POST', `/api/cart/${cartId}/items`, { productId: product.id, qty: 1 }));
      setStatus(`Added ${product.name}`);
    } catch (error) {
      setStatus(`Could not add ${product.name}: ${error.message}`, true);
    }
  });

  row.append(label, qty, add);
  return row;
}

checkoutButton.addEventListener('click', async () => {
  try {
    const order = await api('POST', '/api/checkout', { cartId });
    setStatus(
      `Order ${order.orderId} placed: ${money(order.total)} + ${money(order.shipping)} shipping`,
    );
    await newCart();
  } catch (error) {
    setStatus(`Checkout failed: ${error.message}`, true);
  }
});

try {
  const products = await api('GET', '/api/products');
  productsEl.append(...products.map(renderProduct));
  await newCart();
} catch (error) {
  setStatus(`Could not load the shop: ${error.message}`, true);
}
