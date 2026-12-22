interface UserLabelProps {
  /** The user from the session (read by the shell). May be partial, so we render defensively and show nothing when empty. */
  user?: { name?: string | null; email?: string | null } | null;
}

/**
 * The header's user label: name, falling back to email. Presentational only —
 * the session is read once by the shell and passed in. (Sign-out lives in the drawer.)
 */
export default function UserLabel({ user }: UserLabelProps) {
  const label = user?.name ?? user?.email ?? undefined;

  if (!label) return null;

  return <span className="truncate">{label}</span>;
}
