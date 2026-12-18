/** Each team gets its own first seat free. Stripe quantities exclude that seat. */
export const billableSeats = (members: number) => Math.max(0, members - 1);
export const monthlyTeamPrice = (members: number) => 20 * billableSeats(members);
