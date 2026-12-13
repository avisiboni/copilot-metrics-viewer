interface SeatInput {
    assignee?: { login: string; id: number } | null;
    assigning_team?: { name: string } | null;
    created_at: string;
    last_activity_at: string;
    last_activity_editor: string;
    plan_type: string;
}

export class Seat {
    login: string;
    id: number;
    team: string;
    created_at: string;
    last_activity_at: string;
    last_activity_editor: string;
    plan_type: string;
    /** Organization directory email when enriched (GraphQL / SAML). */
    email?: string | null;
    /** Organization directory display name when enriched. */
    name?: string | null;
    /** True when this row is a former seat reconstructed from usage in the selected range. */
    seat_removed?: boolean;
    /** Last day the seat was known assigned (usage), YYYY-MM-DD. Null if still assigned. */
    removed_at?: string | null;

    constructor(value: unknown) {
        const data = value as SeatInput;
        // Empty string (not a real GitHub login) when there's no assignee, so
        // the self-only filter can never match an assigneeless seat to a caller.
        this.login = data.assignee ? data.assignee.login : (data.login || '');
        this.id = data.assignee ? data.assignee.id : (data.id || 0);
        this.team = data.assigning_team ? data.assigning_team.name : (data.team || '');
        this.created_at = data.created_at;
        this.last_activity_at = data.last_activity_at;
        this.last_activity_editor = data.last_activity_editor;
        this.plan_type = data.plan_type;
    this.email = data.email ?? data.assignee?.email ?? null;
    this.name = data.name ?? data.assignee?.name ?? null;
    this.seat_removed = Boolean(data.seat_removed);
    this.removed_at = data.removed_at ?? null;
}
}

export class TotalSeats {
    total_seats: number;
    seats: Seat[];

    constructor(value: unknown) {
        const data = value as { total_seats: number; seats: unknown[] };
        this.total_seats = data.total_seats;
        this.seats = data.seats.map(seat => new Seat(seat));
    }
}