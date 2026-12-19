import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { ApiError, errorMessage } from '../api/client';
import {
  DECIMAL_UNITS,
  WHOLE_UNITS,
  type AdjustmentType,
  type Category,
  type Product,
  type ProductInput,
  type ProductPatch,
  type StockBalance,
  type Unit,
} from '../api/types';
import { useShop } from '../auth/session';
import { Badge, Card, Dialog, Empty, ErrorBanner, Loading, PageHead, SearchInput, useToast } from '../components/ui';
import { dateTimeOf } from '../lib/dates';
import { newId, useCategories, useStockBranch, useTz } from '../lib/hooks';
import {
  decimalSign,
  formatMoney,
  formatMoneyCompact,
  formatQuantity,
  formatScaled,
  isMoneyString,
  isQuantityString,
  parseScaled,
} from '../lib/money';

type Tab = 'products' | 'low' | 'movements' | 'categories';
const TABS: { key: Tab; label: string }[] = [
  { key: 'products', label: 'Products' },
  { key: 'low', label: 'Low stock' },
  { key: 'movements', label: 'Stock movements' },
  { key: 'categories', label: 'Categories' },
];

const UNIT_NAMES: Record<Unit, string> = {
  piece: 'piece',
  pack: 'pack',
  dozen: 'dozen',
  carton: 'carton',
  kg: 'kg',
  g: 'gram',
  litre: 'litre',
  ml: 'ml',
  metre: 'metre',
};

function useInventoryMap() {
  const { shop, orgId, perms } = useShop();
  const stock = useStockBranch();
  const q = useQuery({
    queryKey: [orgId, 'inventory', stock.branchId, 'all'],
    queryFn: () => shop.inventory(stock.branchId as string),
    enabled: perms.has('inventory.view') && !!stock.branchId,
  });
  const map = useMemo(() => new Map((q.data ?? []).map((b) => [b.productId, b])), [q.data]);
  return { map, query: q, stock };
}

function stockBadge(b: StockBalance | undefined, status: Product['status']) {
  if (status === 'archived') return <Badge tone="neutral">Archived</Badge>;
  if (!b) return null;
  if (decimalSign(b.quantity) <= 0) return <Badge tone="bad">Out</Badge>;
  if (b.low) return <Badge tone="warn">Low</Badge>;
  return <Badge tone="ok">OK</Badge>;
}

export function ProductsPage() {
  const { shop, orgId, perms } = useShop();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.key === params.get('tab'))?.key ?? 'products') as Tab;
  const setTab = (t: Tab) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    setParams(next, { replace: true });
  };
  const inv = useInventoryMap();
  const summary = useQuery({
    queryKey: [orgId, 'inventory-summary', inv.stock.branchId],
    queryFn: () => shop.inventorySummary(inv.stock.branchId),
    enabled: perms.has('inventory.view'),
    retry: false,
  });
  const [panel, setPanel] = useState<{ mode: 'add' } | { mode: 'edit'; product: Product } | null>(null);
  const [stockDialog, setStockDialog] = useState<{ type: 'count' | AdjustmentType; productId?: string } | null>(null);
  const [toast, showToast] = useToast();

  const lowCount = summary.data ? summary.data.low + summary.data.out : (inv.query.data?.filter((b) => b.low).length ?? undefined);
  const activeCount = inv.query.data?.length;
  const eyebrow = [
    activeCount !== undefined ? `${activeCount.toLocaleString('en-US')} active products` : null,
    summary.data?.stockValueAtCost ? `stock value ${formatMoneyCompact(summary.data.stockValueAtCost, { currency: true })} at cost` : null,
    inv.stock.isFallback && inv.stock.name ? `stock shown for ${inv.stock.name}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <PageHead
        eyebrow={eyebrow || undefined}
        title="Products and stock"
        actions={
          <>
            <button type="button" className="btn" disabled title="CSV import is coming soon">
              Import CSV
            </button>
            {perms.has('inventory.adjust') ? (
              <button type="button" className="btn" disabled={!inv.stock.branchId} onClick={() => setStockDialog({ type: 'count' })}>
                Stock count
              </button>
            ) : null}
            {perms.has('products.create') ? (
              <button type="button" className="btn primary" onClick={() => setPanel({ mode: 'add' })}>
                + Add product
              </button>
            ) : null}
          </>
        }
      />
      <div className="tabs" role="tablist" aria-label="Products and stock">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
            {t.label}
            {t.key === 'low' && lowCount !== undefined ? ` (${lowCount})` : ''}
          </button>
        ))}
      </div>
      <div className={panel ? 'cols-main-side' : undefined}>
        <div role="tabpanel">
          {tab === 'products' ? <ProductsTab inv={inv.map} onEdit={(p) => setPanel({ mode: 'edit', product: p })} /> : null}
          {tab === 'low' ? <LowStockTab onAddStock={(productId) => setStockDialog({ type: 'purchase', productId })} /> : null}
          {tab === 'movements' ? <MovementsTab /> : null}
          {tab === 'categories' ? <CategoriesTab /> : null}
        </div>
        {panel ? (
          <ProductForm
            key={panel.mode === 'edit' ? panel.product.id : 'add'}
            product={panel.mode === 'edit' ? panel.product : undefined}
            onClose={() => setPanel(null)}
            onSaved={(msg) => {
              showToast(msg);
              setPanel(null);
            }}
          />
        ) : null}
      </div>
      {stockDialog ? (
        <StockDialog
          initialType={stockDialog.type}
          initialProductId={stockDialog.productId}
          inventory={inv.query.data ?? []}
          onClose={() => setStockDialog(null)}
          onDone={(m) => showToast(m)}
        />
      ) : null}
      {toast}
    </>
  );
}

// ---------------------------------------------------------------- products tab

function ProductsTab({ inv, onEdit }: { inv: Map<string, StockBalance>; onEdit: (p: Product) => void }) {
  const { shop, orgId, perms } = useShop();
  const categoryData = useCategories().data;
  const categories = useMemo(() => categoryData ?? [], [categoryData]);
  const catName = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [stockFilter, setStockFilter] = useState<'any' | 'low' | 'out' | 'archived'>('any');
  const status = stockFilter === 'archived' ? 'archived' : 'active';
  const q = useInfiniteQuery({
    queryKey: [orgId, 'products', search.trim(), categoryId, status],
    queryFn: ({ pageParam }) =>
      shop.products({
        q: search.trim() || undefined,
        categoryId: categoryId || undefined,
        status,
        limit: 50,
        cursor: pageParam,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const showCost = perms.has('purchases.manage') || perms.has('reports.view_profit');
  const items = (q.data?.pages.flatMap((p) => p.items) ?? []).filter((p) => {
    const b = inv.get(p.id);
    if (stockFilter === 'low') return !!b?.low;
    if (stockFilter === 'out') return !!b && decimalSign(b.quantity) <= 0;
    return true;
  });
  const canEdit = perms.has('products.update');

  return (
    <Card bodyless>
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Name, SKU or barcode" label="Search products" />
        <select className="select auto" aria-label="Category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">All categories</option>
          {categories
            .filter((c) => c.status === 'active')
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
        <select
          className="select auto"
          aria-label="Stock"
          value={stockFilter}
          onChange={(e) => setStockFilter(e.target.value as typeof stockFilter)}
        >
          <option value="any">Any stock</option>
          <option value="low">Low stock</option>
          <option value="out">Out of stock</option>
          <option value="archived">Archived products</option>
        </select>
      </div>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorBanner error={q.error} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <Empty>No products found.</Empty>
      ) : (
        <div className={`table-wrap ${q.isPlaceholderData ? 'refetching' : ''}`}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col">Barcode</th>
                <th scope="col">Category</th>
                <th scope="col">Unit</th>
                {showCost ? <th scope="col" className="num">Cost</th> : null}
                <th scope="col" className="num">Price</th>
                <th scope="col" className="num">Stock</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {items.map((p) => {
                const b = inv.get(p.id);
                return (
                  <tr key={p.id} className={canEdit ? 'clickable' : undefined} onClick={canEdit ? () => onEdit(p) : undefined}>
                    <td className="strong">
                      {canEdit ? (
                        <button type="button" className="linkbtn plain-link" onClick={() => onEdit(p)}>
                          {p.name}
                        </button>
                      ) : (
                        p.name
                      )}
                    </td>
                    <td className="mono">{p.barcodes[0] ?? <span className="muted">No barcode</span>}</td>
                    <td>{p.categoryId ? (catName.get(p.categoryId) ?? '—') : '—'}</td>
                    <td>{UNIT_NAMES[p.unit] ?? p.unit}</td>
                    {showCost ? <td className="num">{formatMoney(p.purchaseCost, { currency: false })}</td> : null}
                    <td className="num strong">{formatMoney(p.sellingPrice, { currency: false })}</td>
                    <td className="num">{b ? formatQuantity(b.quantity) : '—'}</td>
                    <td>{stockBadge(b, p.status)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage ? (
        <div className="table-foot">
          <span />
          <button type="button" className="btn" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
            {q.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </button>
        </div>
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------- product form

function splitBarcodes(s: string): string[] {
  return [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))];
}

function ProductForm({ product, onClose, onSaved }: { product?: Product; onClose: () => void; onSaved: (msg: string) => void }) {
  const { shop, orgId, perms } = useShop();
  const qc = useQueryClient();
  const categories = (useCategories().data ?? []).filter((c) => c.status === 'active' || c.id === product?.categoryId);
  const stock = useStockBranch();
  const showCost = perms.has('purchases.manage') || perms.has('reports.view_profit');
  const canPrice = !product || perms.has('prices.update');
  const canOpening = !product && perms.has('inventory.adjust') && !!stock.branchId;
  const [opId] = useState(newId);

  const [f, setF] = useState({
    name: product?.name ?? '',
    barcodes: product?.barcodes.join(', ') ?? '',
    sku: product?.sku ?? '',
    categoryId: product?.categoryId ?? '',
    decimal: product ? product.decimalQuantity : false,
    unit: (product?.unit ?? 'piece') as Unit,
    purchaseCost: product?.purchaseCost ?? '',
    sellingPrice: product?.sellingPrice ?? '',
    openingStock: '',
    minStock: product?.minStock ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const units = f.decimal ? DECIMAL_UNITS : WHOLE_UNITS;

  const errors: Partial<Record<keyof typeof f, string>> = {};
  if (!f.name.trim()) errors.name = 'Required';
  if (!isMoneyString(f.sellingPrice)) errors.sellingPrice = 'Enter a price like 250 or 250.50';
  if (f.purchaseCost && !isMoneyString(f.purchaseCost)) errors.purchaseCost = 'Enter an amount like 228';
  if (f.minStock && !isQuantityString(f.minStock)) errors.minStock = 'Enter a number';
  if (f.openingStock && !isQuantityString(f.openingStock)) errors.openingStock = 'Enter a number';
  if (!f.decimal) {
    if (f.openingStock && !/^\d+(\.0+)?$/.test(f.openingStock)) errors.openingStock = 'Whole units only';
  }
  if (splitBarcodes(f.barcodes).some((b) => b.length > 64)) errors.barcodes = 'Barcode too long';
  const valid = Object.keys(errors).length === 0;

  const m = useMutation({
    mutationFn: async () => {
      const barcodes = splitBarcodes(f.barcodes);
      if (!product) {
        const input: ProductInput = { name: f.name.trim(), unit: f.unit, sellingPrice: f.sellingPrice.trim() };
        if (f.sku.trim()) input.sku = f.sku.trim();
        if (f.categoryId) input.categoryId = f.categoryId;
        if (showCost && f.purchaseCost.trim()) input.purchaseCost = f.purchaseCost.trim();
        if (f.minStock.trim()) input.minStock = f.minStock.trim();
        if (barcodes.length) input.barcodes = barcodes;
        const created = await shop.createProduct(input);
        if (canOpening && f.openingStock && parseScaled(f.openingStock, 3) > 0n && stock.branchId) {
          try {
            await shop.adjust({
              clientOperationId: opId,
              branchId: stock.branchId,
              note: 'Opening stock',
              items: [
                {
                  productId: created.id,
                  type: 'opening',
                  quantity: f.openingStock.trim(),
                  ...(showCost && f.purchaseCost.trim() ? { unitCost: f.purchaseCost.trim() } : {}),
                },
              ],
            });
          } catch (e) {
            throw new Error(`The product was saved, but the opening stock was not: ${errorMessage(e)}`, { cause: e });
          }
        }
        return 'Product added.';
      }
      const patch: ProductPatch = { version: product.version };
      if (f.name.trim() !== product.name) patch.name = f.name.trim();
      if ((f.sku.trim() || null) !== product.sku) patch.sku = f.sku.trim() || null;
      if ((f.categoryId || null) !== product.categoryId) patch.categoryId = f.categoryId || null;
      if (f.unit !== product.unit) patch.unit = f.unit;
      if (canPrice && f.sellingPrice.trim() !== product.sellingPrice) patch.sellingPrice = f.sellingPrice.trim();
      if (showCost && (f.purchaseCost.trim() || null) !== (product.purchaseCost ?? null))
        patch.purchaseCost = f.purchaseCost.trim() || null;
      if ((f.minStock.trim() || null) !== product.minStock) patch.minStock = f.minStock.trim() || null;
      if (barcodes.join(',') !== product.barcodes.join(',')) patch.barcodes = barcodes;
      if (Object.keys(patch).length === 1) return 'Nothing changed.';
      await shop.updateProduct(product.id, patch);
      return 'Product saved.';
    },
    onSuccess: (msg) => {
      void qc.invalidateQueries({ queryKey: [orgId, 'products'] });
      void qc.invalidateQueries({ queryKey: [orgId, 'inventory'] });
      void qc.invalidateQueries({ queryKey: [orgId, 'inventory-summary'] });
      onSaved(msg);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409 && product) {
        setError('Someone else changed this product, or that barcode/SKU is already used. Close and reopen it to see the latest, then try again.');
      } else setError(errorMessage(e));
    },
  });

  const archive = useMutation({
    mutationFn: () =>
      shop.updateProduct(product!.id, { version: product!.version, status: product!.status === 'active' ? 'archived' : 'active' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [orgId, 'products'] });
      onSaved(product!.status === 'active' ? 'Product archived.' : 'Product restored.');
    },
    onError: (e) => setError(errorMessage(e)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (valid && !m.isPending) m.mutate();
  }

  const fieldErr = (k: keyof typeof f) => (errors[k] && f[k] !== '' ? <span className="field-error">{errors[k]}</span> : null);

  return (
    <section className="card panel side-panel" aria-label={product ? 'Edit product' : 'Add product'}>
      <form className="stack" onSubmit={submit} noValidate>
        <div className="panel-head">
          <h2>{product ? 'Edit product' : 'Add product'}</h2>
          <button type="button" className="linkbtn small" onClick={onClose}>
            Close
          </button>
        </div>
        {error ? (
          <div className="banner error" role="alert">
            {error}
          </div>
        ) : null}
        <label className="field">
          <span>Product name</span>
          <input className="input" maxLength={120} value={f.name} onChange={(e) => set('name', e.target.value)} required />
        </label>
        <label className="field">
          <span>
            Barcode <span className="hint">(separate several with commas)</span>
          </span>
          <input className="input mono" maxLength={700} inputMode="numeric" value={f.barcodes} onChange={(e) => set('barcodes', e.target.value)} />
          {fieldErr('barcodes')}
        </label>
        <div className="row2">
          <label className="field">
            <span>Category</span>
            <select className="select" value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
              <option value="">None</option>
              {categories.map((c: Category) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Unit</span>
            <select className="select" value={f.unit} onChange={(e) => set('unit', e.target.value as Unit)}>
              {units.map((u) => (
                <option key={u} value={u}>
                  {UNIT_NAMES[u]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="row2">
          {showCost ? (
            <label className="field">
              <span>Purchase cost</span>
              <input className="input" inputMode="decimal" value={f.purchaseCost} onChange={(e) => set('purchaseCost', e.target.value.trim())} />
              {fieldErr('purchaseCost')}
            </label>
          ) : null}
          <label className="field">
            <span>Selling price</span>
            <input
              className="input"
              inputMode="decimal"
              value={f.sellingPrice}
              disabled={!canPrice}
              title={canPrice ? undefined : 'You cannot change prices'}
              onChange={(e) => set('sellingPrice', e.target.value.trim())}
            />
            {fieldErr('sellingPrice')}
          </label>
        </div>
        <div className="row2">
          {canOpening ? (
            <label className="field">
              <span>Opening stock</span>
              <input className="input" inputMode="decimal" value={f.openingStock} onChange={(e) => set('openingStock', e.target.value.trim())} />
              {fieldErr('openingStock')}
            </label>
          ) : null}
          <label className="field">
            <span>Low-stock alert at</span>
            <input className="input" inputMode="decimal" value={f.minStock} onChange={(e) => set('minStock', e.target.value.trim())} />
            {fieldErr('minStock')}
          </label>
        </div>
        <label className="field">
          <span>
            SKU <span className="hint">(optional, your own code)</span>
          </span>
          <input className="input" maxLength={40} value={f.sku} onChange={(e) => set('sku', e.target.value)} />
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={f.decimal}
            onChange={(e) => {
              const decimal = e.target.checked;
              setF((x) => ({ ...x, decimal, unit: decimal ? 'kg' : 'piece' }));
            }}
          />
          Allow decimal quantity (sold by weight or length)
        </label>
        {canOpening && stock.isFallback && stock.name ? (
          <p className="small muted">Opening stock goes to {stock.name}. Choose a branch in the sidebar to change it.</p>
        ) : null}
        <div className="panel-actions">
          <button type="button" className="btn lg" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary lg" disabled={!valid || m.isPending}>
            {m.isPending ? 'Saving…' : 'Save product'}
          </button>
        </div>
        {product && perms.has('products.update') ? (
          <button type="button" className="linkbtn small" disabled={archive.isPending} onClick={() => archive.mutate()}>
            {product.status === 'active' ? 'Archive this product (hide it from the till)' : 'Restore this product'}
          </button>
        ) : null}
      </form>
    </section>
  );
}

// ---------------------------------------------------------------- stock dialog (count, purchase, write-off)

const STOCK_TYPES: { value: 'count' | AdjustmentType; label: string }[] = [
  { value: 'count', label: 'Stock count (set the counted quantity)' },
  { value: 'purchase', label: 'Purchase (stock in)' },
  { value: 'damage', label: 'Damaged (stock out)' },
  { value: 'expiry', label: 'Expired (stock out)' },
  { value: 'loss', label: 'Lost or stolen (stock out)' },
];

/** counted − current, in thousandths, as a signed decimal string. */
export function countDelta(counted: string, current: string): string {
  return formatScaled(parseScaled(counted, 3) - parseScaled(current, 3), 3);
}

function StockDialog({
  initialType,
  initialProductId,
  inventory,
  onClose,
  onDone,
}: {
  initialType: 'count' | AdjustmentType;
  initialProductId?: string;
  inventory: StockBalance[];
  onClose: () => void;
  onDone: (m: string) => void;
}) {
  const { shop, orgId, perms } = useShop();
  const qc = useQueryClient();
  const stock = useStockBranch();
  const [type, setType] = useState(initialType);
  const [productId, setProductId] = useState(initialProductId ?? '');
  const [qty, setQty] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [reason, setReason] = useState('');
  const [opId] = useState(newId);
  const showCost = perms.has('purchases.manage') || perms.has('reports.view_profit');
  const balance = inventory.find((b) => b.productId === productId);
  const whole = balance ? (WHOLE_UNITS as readonly string[]).includes(balance.unit) : true;

  let err: string | null = null;
  if (qty && !isQuantityString(qty)) err = 'Enter a number like 12 or 1.5';
  else if (qty && whole && !/^\d+(\.0+)?$/.test(qty)) err = 'Whole units only';
  else if (unitCost && !isMoneyString(unitCost)) err = 'Enter a cost like 228';
  const delta = balance && qty && !err ? (type === 'count' ? countDelta(qty, balance.quantity) : qty) : null;
  const valid = !!balance && !!qty && !err && !!delta && decimalSign(delta) !== 0;

  const m = useMutation({
    mutationFn: () => {
      const signed = type === 'count' || type === 'purchase' ? delta! : `-${qty}`;
      return shop.adjust({
        clientOperationId: opId,
        branchId: stock.branchId!,
        items: [
          {
            productId,
            type: type === 'count' ? 'adjustment' : type,
            quantity: signed,
            ...(type === 'purchase' && showCost && unitCost ? { unitCost } : {}),
            ...(reason.trim() ? { reason: reason.trim() } : {}),
          },
        ],
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [orgId, 'inventory'] });
      void qc.invalidateQueries({ queryKey: [orgId, 'inventory-summary'] });
      void qc.invalidateQueries({ queryKey: [orgId, 'movements'] });
      onDone('Stock updated.');
      onClose();
    },
  });

  return (
    <Dialog open title={stock.name ? `Update stock · ${stock.name}` : 'Update stock'} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !m.isPending) m.mutate();
        }}
      >
        <label className="field">
          <span>What are you recording?</span>
          <select className="select" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            {STOCK_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Product</span>
          <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)}>
            <option value="">Choose a product…</option>
            {inventory.map((b) => (
              <option key={b.productId} value={b.productId}>
                {b.name} · {formatQuantity(b.quantity, b.unit)} in stock
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{type === 'count' ? 'Counted quantity' : 'Quantity'}</span>
          <input className="input" inputMode="decimal" value={qty} aria-invalid={!!err} onChange={(e) => setQty(e.target.value.trim())} />
          {err ? <span className="field-error">{err}</span> : null}
          {type === 'count' && delta && balance ? (
            <span className="hint">
              Change: {decimalSign(delta) > 0 ? '+' : ''}
              {formatQuantity(delta, balance.unit)}
            </span>
          ) : null}
        </label>
        {type === 'purchase' && showCost ? (
          <label className="field">
            <span>
              Cost per unit <span className="hint">(optional; updates the average cost)</span>
            </span>
            <input className="input" inputMode="decimal" value={unitCost} onChange={(e) => setUnitCost(e.target.value.trim())} />
          </label>
        ) : null}
        <label className="field">
          <span>
            Note <span className="hint">(optional)</span>
          </span>
          <input className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        {m.isError ? (
          <div className="banner error" role="alert">
            {errorMessage(m.error)}
          </div>
        ) : null}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!valid || m.isPending}>
            {m.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- low stock

function LowStockTab({ onAddStock }: { onAddStock: (productId: string) => void }) {
  const { shop, orgId, perms } = useShop();
  const stock = useStockBranch();
  const q = useQuery({
    queryKey: [orgId, 'inventory', stock.branchId, 'low'],
    queryFn: () => shop.inventory(stock.branchId!, true),
    enabled: perms.has('inventory.view') && !!stock.branchId,
  });
  if (!perms.has('inventory.view')) return <Empty>You cannot view stock.</Empty>;
  if (!stock.branchId) return <Empty>Add a branch first.</Empty>;
  return (
    <Card bodyless>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorBanner error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <Empty>Nothing is running low at {stock.name}.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col" className="num">In stock</th>
                <th scope="col" className="num">Minimum</th>
                <th scope="col">Status</th>
                {perms.has('inventory.adjust') ? <th scope="col"><span className="sr-only">Actions</span></th> : null}
              </tr>
            </thead>
            <tbody>
              {q.data.map((b) => (
                <tr key={b.productId}>
                  <td className="strong">{b.name}</td>
                  <td className={`num strong ${decimalSign(b.quantity) <= 0 ? 'neg' : 'warn-text'}`}>{formatQuantity(b.quantity, b.unit)}</td>
                  <td className="num">{formatQuantity(b.minStock, b.unit)}</td>
                  <td>{stockBadge(b, 'active')}</td>
                  {perms.has('inventory.adjust') ? (
                    <td className="right">
                      <button type="button" className="linkbtn" onClick={() => onAddStock(b.productId)}>
                        Record purchase
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- movements

const MOVEMENT_LABEL: Record<string, string> = {
  opening: 'Opening stock',
  purchase: 'Purchase',
  sale: 'Sale',
  adjustment: 'Stock count',
  damage: 'Damaged',
  expiry: 'Expired',
  loss: 'Lost',
  return: 'Returned',
};

function MovementsTab() {
  const { shop, orgId, perms } = useShop();
  const tz = useTz();
  const stock = useStockBranch();
  const q = useInfiniteQuery({
    queryKey: [orgId, 'movements', stock.branchId],
    queryFn: ({ pageParam }) => shop.movements({ branchId: stock.branchId!, before: pageParam, limit: 50 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: perms.has('inventory.view') && !!stock.branchId,
  });
  if (!perms.has('inventory.view')) return <Empty>You cannot view stock.</Empty>;
  if (!stock.branchId) return <Empty>Add a branch first.</Empty>;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Card bodyless>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorBanner error={q.error} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <Empty>No stock movements yet.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Product</th>
                <th scope="col">Type</th>
                <th scope="col" className="num">Change</th>
                <th scope="col" className="num">After</th>
                <th scope="col">Note</th>
              </tr>
            </thead>
            <tbody>
              {items.map((mv) => (
                <tr key={mv.id}>
                  <td>{dateTimeOf(tz, mv.createdAt)}</td>
                  <td className="strong">{mv.productName}</td>
                  <td>{MOVEMENT_LABEL[mv.type] ?? mv.type}</td>
                  <td className={`num ${decimalSign(mv.quantityDelta) < 0 ? 'neg' : 'pos'}`}>
                    {decimalSign(mv.quantityDelta) > 0 ? '+' : ''}
                    {formatQuantity(mv.quantityDelta)}
                  </td>
                  <td className="num">{formatQuantity(mv.quantityAfter)}</td>
                  <td className="muted">{mv.reason ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage ? (
        <div className="table-foot">
          <span />
          <button type="button" className="btn" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
            {q.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </button>
        </div>
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------- categories

function CategoriesTab() {
  const { shop, orgId, perms } = useShop();
  const qc = useQueryClient();
  const q = useCategories();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const invalidate = () => void qc.invalidateQueries({ queryKey: [orgId, 'categories'] });
  const create = useMutation({
    mutationFn: () => shop.createCategory(name.trim()),
    onSuccess: () => {
      setName('');
      invalidate();
    },
  });
  const update = useMutation({
    mutationFn: (v: { id: string; patch: { name?: string; status?: 'active' | 'archived' } }) => shop.updateCategory(v.id, v.patch),
    onSuccess: () => {
      setEditing(null);
      invalidate();
    },
  });
  const canCreate = perms.has('products.create');
  const canUpdate = perms.has('products.update');
  const err = create.error ?? update.error;

  return (
    <Card bodyless>
      {canCreate ? (
        <form
          className="toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() && !create.isPending) create.mutate();
          }}
        >
          <input className="input grow" maxLength={60} placeholder="New category, e.g. Dairy" aria-label="New category name" value={name} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn primary" disabled={!name.trim() || create.isPending}>
            Add category
          </button>
        </form>
      ) : null}
      {err ? <ErrorBanner error={err} /> : null}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorBanner error={q.error} />
      ) : q.data.length === 0 ? (
        <Empty>No categories yet.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Status</th>
                {canUpdate ? <th scope="col"><span className="sr-only">Actions</span></th> : null}
              </tr>
            </thead>
            <tbody>
              {q.data.map((c) => (
                <tr key={c.id}>
                  <td className="strong">
                    {editing?.id === c.id ? (
                      <form
                        className="page-actions"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (editing.name.trim()) update.mutate({ id: c.id, patch: { name: editing.name.trim() } });
                        }}
                      >
                        <input className="input" maxLength={60} aria-label="Category name" value={editing.name} onChange={(e) => setEditing({ id: c.id, name: e.target.value })} />
                        <button className="btn primary" type="submit" disabled={update.isPending}>
                          Save
                        </button>
                        <button className="btn" type="button" onClick={() => setEditing(null)}>
                          Cancel
                        </button>
                      </form>
                    ) : (
                      c.name
                    )}
                  </td>
                  <td>{c.status === 'active' ? <Badge tone="ok">Active</Badge> : <Badge tone="neutral">Archived</Badge>}</td>
                  {canUpdate ? (
                    <td className="right">
                      <span className="page-actions">
                        <button
                          type="button"
                          className="linkbtn"
                          aria-label={`Rename ${c.name}`}
                          onClick={() => setEditing({ id: c.id, name: c.name })}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          className="linkbtn"
                          aria-label={`${c.status === 'active' ? 'Archive' : 'Restore'} ${c.name}`}
                          onClick={() => update.mutate({ id: c.id, patch: { status: c.status === 'active' ? 'archived' : 'active' } })}
                        >
                          {c.status === 'active' ? 'Archive' : 'Restore'}
                        </button>
                      </span>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
