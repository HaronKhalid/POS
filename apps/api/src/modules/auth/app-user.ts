/** The signed-in user as every request sees it. Never contains the password hash. */
export interface AppUser {
  id: string;
  email: string | null;
  fullName: string;
  phone: string | null;
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AppUser;
  }
}
