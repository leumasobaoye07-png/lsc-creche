/** WhatsApp text a parent sends a collector with today's verse. */
export const verseMessage = (r: { full_name: string; ref: string; body: string }, child?: string) =>
  `Hello ${r.full_name.split(" ")[0]}, to collect ${child || "my child"} from LSC Abuja Crèche today: sign the register at the door, then say this code to the staff:\n\n*${r.ref}*\n\n(It reads: "${r.body}" Worth memorising!)\n\nBring a photo ID. Valid today only. Please don't share it.`;
