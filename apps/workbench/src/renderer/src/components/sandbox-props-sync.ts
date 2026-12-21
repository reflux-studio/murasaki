/**
 * Decide whether the host should stream `set-props` to a sandbox iframe.
 * Direct `src` mounts (built-in DsLanguageBoard) carry their own shell-injected props and must
 * never be overwritten by an empty `set-props` payload.
 */
export function shouldPostSetProps(
  hasManagedTarget: boolean,
  props: Record<string, unknown>,
): boolean {
  return hasManagedTarget || Object.keys(props).length > 0;
}
