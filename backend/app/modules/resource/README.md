# Resource Planning

The API is mounted at `/api/resource-planning`. Resource managers upload through
`POST /uploads/{kind}` using the multipart field `file`. Use
`GET /templates` for the exact CSV headers.

| Kind | Key | Notes |
| --- | --- | --- |
| `part-master` | part number | Creates parts or updates their names using the existing IDs. |
| `bom` | parent part, component part | Positive usage quantity |
| `inventory` | part number, location | On-hand, reserved, and safety stock |
| `po` | PO number, schedule line | Upload suppliers first. Header fields must match across lines. |
| `demand` | part number, period start | Demand quantity for the stated period |
| `supplier` | supplier code | Lead time in days and on-time rate from 0 to 1 |
| `price` | part number | Unit price in the planning currency |

Start with **Data Management → Part Master → Import parts CSV** on an empty database.
Its template is `part_number,name`. BOM, inventory, PO, demand and price imports
require the referenced parts to exist. CSV dates use `YYYY-MM-DD`. A successful upload replaces matching keys and
adds new keys. Other keys remain in place. Any bad row rejects the complete file.
The audit receipt records the filename, uploader, time, and accepted row count.
PO headers and schedule lines are stored separately.

Constraints are maintained by Resource and read by other modules through
`api.py`. Blackout values use `YYYY-MM-DD:YYYY-MM-DD`. Lead time, maximum
expedite days, and weekly capacity use nonnegative whole values. A revision can
be marked ready after both parts have inventory and demand rows. Empty PO and
BOM scopes are valid. Missing unit prices remain unknown.

Reports are saved per ECR revision and remain drafts until explicitly submitted.
The report can be submitted once stock exposure, shortage risk, the lead-time
check, and the summary are recorded. Missing cost and stock-dumping inputs and
profit are marked as awaiting finance input.
