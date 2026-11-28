export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

/** Length is the only rule: no complexity requirements. */
export function isValidPassword(password: string) {
  return password.length >= PASSWORD_MIN && password.length <= PASSWORD_MAX;
}
