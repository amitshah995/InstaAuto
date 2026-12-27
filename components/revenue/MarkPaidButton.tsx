"use client"

/**
 * "Mark as paid" for one contact: records an offline/manual sale (UPI, cash, bank transfer) so it counts in revenue
 * attribution like an online payment.
 *
 * Who uses it: app/dashboard/contacts/page.tsx (one per row, only for roles with contacts.write).
 * Calls POST /api/revenue with the amount in rupees as typed; the server converts to integer paise.
 */
import { useState } from "react"
import { IndianRupee, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export function MarkPaidButton({ contactId, name, onDone }: { contactId: string; name?: string | null; onDone?: () => void }) {
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState("")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const valid = /^\d{1,9}(\.\d{1,2})?$/.test(amount.trim().replace(/,/g, "")) && Number(amount.replace(/,/g, "")) > 0

  const save = async () => {
    setBusy(true)
    try {
      const res = await fetch("/api/revenue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId, amount: amount.trim(), note: note.trim() || undefined }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || "Could not save")
      toast.success("Payment recorded")
      setOpen(false)
      setAmount("")
      setNote("")
      onDone?.()
    } catch (e: any) {
      toast.error(e?.message || "Could not save")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setOpen(true)}>
        <IndianRupee className="h-3 w-3" /> Mark as paid
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Mark as paid</DialogTitle>
            <DialogDescription>Record a sale from {name || "this contact"} that was paid outside the DM link (UPI, cash, transfer).</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor={`amt-${contactId}`}>Amount (₹)</Label>
              <Input id={`amt-${contactId}`} inputMode="decimal" placeholder="499" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`note-${contactId}`}>Note (optional)</Label>
              <Input id={`note-${contactId}`} maxLength={200} placeholder="e.g. Paid by UPI" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={save} disabled={!valid || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save payment"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
