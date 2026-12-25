// Event names and dimensions are closed sets. Never pass form or search values.
export const milestones = [
    'request_seen', 'guide_seen', 'request_clicked', 'google_clicked', 'auth_returned',
    'auth_error', 'already_pending', 'form_opened', 'form_started', 'form_closed',
    'enquiry_submitted', 'confirmation_received', 'submission_failed',
    'overview_seen', 'highlights_seen', 'itinerary_seen', 'itinerary_expanded',
    'gallery_seen', 'guides_seen', 'price_seen', 'search_results', 'search_empty',
    'scroll_25', 'scroll_50', 'scroll_75', 'scroll_100', 'active_time',
    'invalid_phone', 'invalid_date', 'invalid_guests', 'invalid_email', 'invalid_name',
] as const;

export type Milestone = typeof milestones[number];
export const details = ['general', 'guide', 'network', 'validation', 'auth', 'server', 'other'] as const;
export type Detail = typeof details[number];
