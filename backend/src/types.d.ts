export interface RequestCtx { requestId: string; ip: string; userAgent: string }
export interface AuthUser {
  id: string; username: string; fullName: string; email: string;
  roleId: string; roleCode: string; roleName: string;
  mustChangePassword: boolean; permissions: Set<string>;
}
declare global {
  namespace Express {
    interface Request { ctx: RequestCtx; user?: AuthUser }
  }
}
