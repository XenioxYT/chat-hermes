import { useCallback, useEffect, useState } from "react"
import { Loader2, ShieldCheck, Trash2, UserPlus, KeyRound } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogClose,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import {
  createUser,
  deleteUser,
  fetchUsers,
  resetUserPassword,
  type ManagedUser,
} from "../api/client"

interface UserManagementBodyProps {
  currentUserId: string
}

export function UserManagementBody({ currentUserId }: UserManagementBodyProps) {
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // New-user form state
  const [newUsername, setNewUsername] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [newRole, setNewRole] = useState<"user" | "admin">("user")

  // Inline password reset state
  const [resetForId, setResetForId] = useState<string | null>(null)
  const [resetPassword, setResetPassword] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setUsers(await fetchUsers())
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load users. Check the connection and try again.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const handleCreate = async () => {
    const username = newUsername.trim()
    if (!username || newPassword.length < 6) {
      setError("Username required and password must be at least 6 characters")
      return
    }
    setBusy(true)
    setError(null)
    try {
      await createUser(username, newPassword, newRole)
      setNewUsername("")
      setNewPassword("")
      setNewRole("user")
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the user. Check the details and try again.")
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (user: ManagedUser) => {
    setBusy(true)
    setError(null)
    try {
      await deleteUser(user.user_id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete the user. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }

  const handleResetPassword = async (user: ManagedUser) => {
    if (resetPassword.length < 6) {
      setError("Password must be at least 6 characters")
      return
    }
    setBusy(true)
    setError(null)
    try {
      await resetUserPassword(user.user_id, resetPassword)
      setResetForId(null)
      setResetPassword("")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't reset the password. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }

  const inputClass =
    "h-9 w-full rounded-lg border border-input bg-transparent px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring placeholder:text-muted-foreground/50"

  return (
    <>
      {/* Create new user */}
        <div className="rounded-xl border border-border/60 bg-muted/20 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <UserPlus className="size-3.5" />
            Create a new account
          </p>
          <div className="flex flex-col gap-2">
            <input
              className={inputClass}
              placeholder="Username"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              autoComplete="off"
            />
            <input
              className={inputClass}
              type="password"
              placeholder="Password (min 6 chars)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="flex gap-1">
                {(["user", "admin"] as const).map((role) => (
                  <button
                    key={role}
                    type="button"
                    onClick={() => setNewRole(role)}
                    className={cn(
                      "rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition-colors",
                      newRole === role
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted/50 text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {role}
                  </button>
                ))}
              </div>
              <Button size="sm" onClick={handleCreate} disabled={busy}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <UserPlus className="size-3.5" />}
                Create
              </Button>
            </div>
          </div>
        </div>

        {error && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}

        {/* User list */}
        <div className="max-h-[40vh] space-y-1.5 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="size-5 animate-spin" />
            </div>
          ) : users.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No users yet</p>
          ) : (
            users.map((user) => {
              const isSelf = user.user_id === currentUserId
              return (
                <div
                  key={user.user_id}
                  className="rounded-xl border border-border/50 bg-card/40 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-sm font-medium">{user.username}</span>
                      <Badge
                        variant={user.role === "admin" ? "default" : "secondary"}
                        className="shrink-0 text-[10px]"
                      >
                        {user.role}
                      </Badge>
                      {isSelf && (
                        <span className="shrink-0 text-[10px] text-muted-foreground">you</span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        title="Reset password"
                        onClick={() =>
                          setResetForId(resetForId === user.user_id ? null : user.user_id)
                        }
                      >
                        <KeyRound className="size-3.5" />
                      </Button>
                      {!isSelf && (
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          title="Delete user"
                          onClick={() => handleDelete(user)}
                          disabled={busy}
                        >
                          <Trash2 className="size-3.5 text-destructive" />
                        </Button>
                      )}
                    </div>
                  </div>
                  {resetForId === user.user_id && (
                    <div className="mt-2 flex gap-2">
                      <input
                        className={inputClass}
                        type="password"
                        placeholder="New password"
                        value={resetPassword}
                        onChange={(e) => setResetPassword(e.target.value)}
                        autoComplete="new-password"
                      />
                      <Button size="sm" onClick={() => handleResetPassword(user)} disabled={busy}>
                        Save
                      </Button>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>

    </>
  )
}

interface UserManagementDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentUserId: string
}

export default function UserManagementDialog({
  open,
  onOpenChange,
  currentUserId,
}: UserManagementDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogTitle className="flex items-center gap-2 text-base font-semibold">
          <ShieldCheck className="size-4 text-primary" />
          Manage users
        </DialogTitle>
        <UserManagementBody currentUserId={currentUserId} />
        <div className="flex justify-end">
          <DialogClose asChild>
            <Button variant="outline" size="sm">
              Done
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}
