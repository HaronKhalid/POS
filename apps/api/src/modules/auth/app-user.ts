/** The signed-in user as every request sees it. Never contains the password hash. */
export interface AppUser {
  id: string;
  email: string | null;
  fullName: string;
  phone: string | null;
  /**
   * Set when the access token came from a PIN sign-in (`dev` claim): the device it was issued on,
   * re-checked on every request. Such a session only works in this device's shop and dies the moment
   * the device is revoked (JwtAuth, AccessGuard).
   */
  pinDevice?: { deviceId: string; organizationId: string; branchId: string };
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AppUser;
  }
}
