# Offline provider-reported OpenAI cost analysis

Use this private operator command only when supplied an authorized, complete JSON snapshot from the documented [OpenAI Costs API](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs). It makes no requests, reads no API keys and does not enable billing or expose a server endpoint:

```sh
node scripts/report-openai-cost-snapshot.cjs --private-dir /private/reports --input /private/reports/costs.json
```

Single complete page or complete array of pages in original order from one query with consistent grouping and filters. Give the file owner-only permissions and keep the directory outside the public app. Optionally choose a known BeyondRep project with `--project-id`; otherwise the script summarizes all supplied rows, which may include unrelated projects. No unnamed project is assigned to BeyondRep. For projects, the report outputs ordinal labels, not identifiers.

Output includes the net amount per currency, the gross amount per currency (the magnitude of every row, so a refund or credit cannot hide same-size spend inside a net total), supplied time bucket, reported billed model and line item. Decimal values are emitted as strings, with no rate catalog or conversion across currencies. Keep incomplete and unattributed values distinct from zero. Each grouping is another view of the same rows; never add tables together. A billed model is not necessarily a request model. The report does not infer app sessions, app customers, feature usage, charges outside the export, reconciliation to a booked invoice, or savings. The fixture files and amounts in tests are synthetic.

The [Usage Dashboard cost CSV](https://help.openai.com/en/articles/20001072-exporting-monthly-usage-details-from-the-api-usage-dashboard) is a different format and is not accepted by this tool.
