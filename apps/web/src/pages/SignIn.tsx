import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { errorMessage } from '../api/client';
import { DEMO_MODE } from '../api/instance';
import { useSession } from '../auth/session';

function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page">
      <section className="auth-brand">
        <div className="brand">
          <div className="logo-tile lg" aria-hidden="true">
            T
          </div>
          <div>
            <div className="brand-title">Digital Takhleeq</div>
            <div className="brand-sub">POS · Owner portal</div>
          </div>
        </div>
        <div>
          <h1>Your entire shop. One mobile app.</h1>
          <p>See today's sales, stock running low and your staff, from any browser.</p>
          <ul>
            <li>Sales and refunds from every counter</li>
            <li>Products, prices and stock</li>
            <li>Employees and what each role can do</li>
          </ul>
        </div>
        <div className="brand-sub">Your session is kept in a secure cookie. Sign out on shared computers.</div>
      </section>
      <section className="auth-form-wrap">
        <div className="auth-form">{children}</div>
      </section>
    </div>
  );
}

export function SignInPage() {
  const { signIn } = useSession();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(email.trim(), password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      setPassword('');
    }
  }

  return (
    <AuthLayout>
      <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
        <div>
          <h2>Sign in</h2>
          <p className="muted">Owners and managers sign in with email and password.</p>
        </div>
        {DEMO_MODE ? (
          <div className="banner warn">Demo mode: any email and password will open the sample shop.</div>
        ) : null}
        {error ? (
          <div className="banner error" role="alert">
            {error}
          </div>
        ) : null}
        <label className="field">
          <span>Email</span>
          <input
            className="input"
            type="email"
            autoComplete="username"
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            required
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <button className="btn primary lg" type="submit" disabled={busy || !email || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="small muted">
          New shop? <Link to="/register">Create shop</Link>
        </p>
        <p className="small muted">Cashiers sign in on the shop phone with their PIN.</p>
      </form>
    </AuthLayout>
  );
}

export function RegisterPage() {
  const { register } = useSession();
  const navigate = useNavigate();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', phone: '', shopName: '', branchName: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const pwShort = form.password.length > 0 && form.password.length < 8;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (form.password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    setBusy(true);
    try {
      await register({
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        password: form.password,
        shopName: form.shopName.trim(),
        ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
        ...(form.branchName.trim() ? { branchName: form.branchName.trim() } : {}),
      });
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
        <div>
          <h2>Create shop</h2>
          <p className="muted">You will be the owner. You can add branches and staff later.</p>
        </div>
        {error ? (
          <div className="banner error" role="alert">
            {error}
          </div>
        ) : null}
        <label className="field">
          <span>Your full name</span>
          <input className="input" required maxLength={100} autoComplete="name" value={form.fullName} onChange={set('fullName')} />
        </label>
        <label className="field">
          <span>Shop name</span>
          <input className="input" required maxLength={100} autoComplete="organization" value={form.shopName} onChange={set('shopName')} />
        </label>
        <label className="field">
          <span>
            First branch <span className="hint">(optional, e.g. Main Bazaar)</span>
          </span>
          <input className="input" maxLength={100} value={form.branchName} onChange={set('branchName')} />
        </label>
        <label className="field">
          <span>Email</span>
          <input className="input" type="email" required maxLength={254} autoComplete="email" value={form.email} onChange={set('email')} />
        </label>
        <label className="field">
          <span>
            Phone <span className="hint">(optional)</span>
          </span>
          <input className="input" type="tel" maxLength={20} autoComplete="tel" value={form.phone} onChange={set('phone')} />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            className="input"
            type="password"
            required
            minLength={8}
            maxLength={128}
            autoComplete="new-password"
            aria-invalid={pwShort}
            value={form.password}
            onChange={set('password')}
          />
          <span className={pwShort ? 'field-error' : 'hint'}>At least 8 characters.</span>
        </label>
        <button
          className="btn primary lg"
          type="submit"
          disabled={busy || !form.fullName || !form.shopName || !form.email || form.password.length < 8}
        >
          {busy ? 'Creating…' : 'Create shop'}
        </button>
        <p className="small muted">
          Already have a shop? <Link to="/signin">Sign in</Link>
        </p>
      </form>
    </AuthLayout>
  );
}
