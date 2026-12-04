// The status_reason texts _post/024 writes when the system closes a teacher's
// RTT enrolment (spec 172 AP-A). They are data in English, the primary
// language, and the only marker of "closed by the system": reactivating the
// teacher reopens, and deleting her removes, only an enrolment with one of
// them. Keep them equal to the SQL.

/** Her teachers row was deactivated while the enrolment was open. */
export const RTT_REASON_DEACTIVATED = "Teacher record deactivated"; // i18n-ignore: stored data, equal to _post/024's SQL
/** The backfill found her inactive, with real RTT records. */
export const RTT_REASON_INACTIVE_AT_BACKFILL = "Teacher record inactive at the RTT backfill"; // i18n-ignore: stored data, equal to _post/024's SQL
