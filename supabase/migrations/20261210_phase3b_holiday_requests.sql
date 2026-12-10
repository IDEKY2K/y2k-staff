-- Holiday requests from My page (10 Dec 2026). A request is a holiday_bookings row with status 'requested'
-- until a manager approves or declines it. The optional note is the person's message to their manager.
-- Applied in Supabase as staff_phase3b_holiday_requests.
alter table public.holiday_bookings add column if not exists note text check (note is null or char_length(note) <= 300);
create index if not exists holiday_bookings_pending on public.holiday_bookings (status, start_date) where status = 'requested';
