# Research

- The sign-in service accepts an e-mail address or a phone number as identity, nothing else. So a username is ours and stands
  in front of the e-mail login.
- `assignment_submissions_decided_check` binds a decision date to approved, changes requested or rejected. A review is none
  of these, so it has its own table (`workbook_reviews`) and the submission stays as it was sent.
- `workbook_progress` has fields for an exemption (when, who, why). A paper completion uses them with a reserved mark that
  the free-text reason refuses, so it needs no further column.
- Password sign-ins and session renewals of a whole hall come from one address, our server. The client library ends a session
  when a renewal is refused because of load; the website has to repeat it instead.
- A session that was ended keeps working until its token runs out, unless the account query also looks at `auth.sessions`.
- Migrations run by date. Applying 0058 before 0054 to 0057 would skip those four without a message.
