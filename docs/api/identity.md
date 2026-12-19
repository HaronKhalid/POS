# API — Identity, shops, staff and devices (Milestone 1)

Base URL `/api/v1`. JSON. Errors use the envelope `{ "error": { code, message, requestId, details } }`.
Auth: `Authorization: Bearer <accessToken>` unless marked **public**. Device routes use `X-Device-Key`.

## Auth

| Method | Path | Access | Body → Response |
|---|---|---|---|
| POST | `/auth/register` | public, 10/min | `{fullName, email, password(≥8), phone?, shopName, branchName?}` → 201 `{accessToken, expiresIn, refreshToken}`. Creates user, shop, branch `B01`, owner membership. 409 if email exists. |
| POST | `/auth/login` | public, 10/min | `{email, password}` → 200 tokens. 401 same message for unknown email or wrong password. |
| POST | `/auth/pin-login` | device key, 10/min | `{membershipId, pin}` → 200 tokens. 401 wrong PIN / wrong branch / revoked device. 429 after 5 wrong PINs (15 min lock). |
| POST | `/auth/refresh` | public | `{refreshToken}` → 200 new pair. Reusing a spent token → 401 and the whole family is revoked. |
| POST | `/auth/logout` | public | `{refreshToken}` → 204 |
| GET | `/auth/me` | signed in | `{user, memberships:[{membershipId, organization, role, permissions[], allBranches, branchIds[], hasPin}]}` |

## Shop and branches — `/organizations/:organizationId`

| Method | Path | Permission |
|---|---|---|
| GET | `` | member |
| PATCH | `` `{name}` | `organization.settings.manage` |
| GET | `/branches` | member (only branches the caller can access) |
| POST | `/branches` `{name, address?, phone?}` | `branches.manage` (code assigned 2, 3, …) |
| PATCH | `/branches/:branchId` `{name?, address?, phone?, status?}` | `branches.manage` |

## Staff

| Method | Path | Permission |
|---|---|---|
| GET | `/roles` | `employees.invite` — system roles with `assignable` for the caller |
| GET | `/members` | `employees.manage` |
| POST | `/members` `{fullName, phone?, roleKey: manager\|cashier, pin, allBranches? \| branchIds[]}` | `employees.invite` |
| PATCH | `/members/:membershipId` `{fullName?, phone?, roleKey?, status?, pin?, allBranches?, branchIds?}` | `employees.manage` |
| PUT | `/me/pin` `{pin}` | member (own PIN) |

Rules: nobody changes their own access; you can only grant or manage a role whose permissions are a strict subset of yours (owner → manager, cashier; manager → cashier); branch-restricted managers only within their branches; `owner` is never assignable. Disabling or re-roling someone revokes their refresh tokens.

## Devices

| Method | Path | Access |
|---|---|---|
| POST | `/organizations/:id/devices` `{branchId, name}` | `devices.manage` → `{device, deviceKey}` — **key shown once**, store it in Android Keystore |
| GET | `/organizations/:id/devices` | `devices.manage` |
| POST | `/organizations/:id/devices/:deviceId/revoke` | `devices.manage` → 204 |
| GET | `/device` | device key → `{device, organization, branch}` |
| GET | `/device/staff` | device key → members who can PIN-sign-in on this device |

## Android sign-in flow
1. Owner signs in with email + password on the phone.
2. Owner registers the phone as a device for a branch; app stores `deviceKey` in the Keystore.
3. Counter screen calls `GET /device/staff` and shows names; a cashier taps their name and enters a PIN → `POST /auth/pin-login`.
4. App keeps the access token in memory and the refresh token encrypted; switching cashier = new PIN sign-in.

**PIN sessions are device-bound** (security review 2026-12-19): a token from `/auth/pin-login` works only in the device's shop (other shops → 404, `/auth/me` lists only that shop) and is refused (401, access and refresh) as soon as the device is revoked. Wrong-PIN attempts are counted before the PIN is checked, so parallel guesses cannot exceed 5 per lock period.
