const statusEl = document.querySelector('[data-testid="status"]');
const productsEl = document.getElementById('products');
const cartEl = document.getElementById('cart');
const cartEmptyEl = document.getElementById('cart-empty');
const checkoutButton = document.querySelector('[data-testid="checkout-button"]');
const productNames = new Map();
const prices = new Map();
const subtotal = document.getElementById('subtotal');
/** productId -> the quantity input of that cart line */
const quantityInputs = new Map();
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

/** The cart line for a product, created the first time the product is in the cart. */
function cartLine(productId) {
  const existing = quantityInputs.get(productId);
  if (existing) return existing;
  const name = productNames.get(productId) ?? productId;
  const row = document.createElement('li');
  const label = document.createElement('span');
  label.textContent = name;

  const qty = document.createElement('input');
  qty.type = 'number';
  qty.min = '0';
  qty.dataset.testid = `qty-${productId}`;
  qty.setAttribute('aria-label', `Quantity of ${name}`);
  qty.addEventListener('change', async () => {
    try {
      const cart = await api('PATCH', `/api/cart/${cartId}/items/${productId}`, {
        qty: Number(qty.value),
      });
      showCart(cart);
      setStatus(`${name} quantity set to ${qty.value}`);
    } catch (error) {
      setStatus(`Could not change ${name}: ${error.message}`, true);
    }
  });

  const quantity = document.createElement('label');
  quantity.append('Quantity', qty);
  row.append(label, quantity);
  cartEl.append(row);
  quantityInputs.set(productId, qty);
  return qty;
}

function showCart(cart) {
  const inCart = new Set(cart.items.map((item) => item.productId));
  for (const [productId, input] of quantityInputs) {
    if (!inCart.has(productId)) {
      input.closest('li')?.remove();
      quantityInputs.delete(productId);
    }
  }
  for (const item of cart.items) {
    const input = cartLine(item.productId);
    // Never overwrite the field someone is typing in: a reply to an earlier change can arrive meanwhile.
    if (input !== document.activeElement) input.value = String(item.qty);
  }
  cartEmptyEl.hidden = cart.items.length > 0;
  subtotal.textContent = money(
    cart.items.reduce((sum, item) => sum + (prices.get(item.productId) ?? 0) * item.qty, 0),
  );
}

async function newCart() {
  ({ cartId } = await api('POST', '/api/cart'));
  showCart({ items: [] });
}

function renderProduct(product) {
  productNames.set(product.id, product.name);
  prices.set(product.id, product.price);
  const row = document.createElement('li');
  const art = document.createElement('div');
  art.classList.add('art', product.id);
  art.setAttribute('aria-hidden', 'true');
  art.append(document.createElement('i'));
  const info = document.createElement('div');
  info.className = 'product-info';
  const label = document.createElement('strong');
  label.textContent = product.name;
  const price = document.createElement('span');
  price.textContent = money(product.price);

  const add = document.createElement('button');
  add.type = 'button';
  add.textContent = 'Add';
  add.setAttribute('aria-label', `Add ${product.name}`);
  add.dataset.testid = `add-${product.id}`;
  add.addEventListener('click', async () => {
    try {
      showCart(await api('POST', `/api/cart/${cartId}/items`, { productId: product.id, qty: 1 }));
      setStatus(`Added ${product.name}`);
    } catch (error) {
      setStatus(`Could not add ${product.name}: ${error.message}`, true);
    }
  });

  info.append(label, price, add);
  row.append(art, info);
  return row;
}

document.querySelector('[data-testid="login-form"]').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = document.querySelector('[data-testid="login-email"]').value;
  const password = document.querySelector('[data-testid="login-password"]').value;
  try {
    const { userId } = await api('POST', '/api/login', { email, password });
    setStatus(`Signed in as ${userId}`);
  } catch (error) {
    setStatus(`Could not sign in: ${error.message}`, true);
  }
});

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
  setStatus('Cart ready');
} catch (error) {
  setStatus(`Could not load the shop: ${error.message}`, true);
}
