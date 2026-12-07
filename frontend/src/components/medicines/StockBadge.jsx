import { Badge } from '../ui/StatusBadge'

/** Stock count with a red "Out of stock" or amber "N low" badge (limit decided by the server). */
export default function StockBadge({ medicine }) {
  if (medicine.stock_quantity === 0) return <Badge tone="bad">Out of stock</Badge>
  if (medicine.is_low_stock) return <Badge tone="warn">{medicine.stock_quantity} low</Badge>
  return <span className="tabular-nums">{medicine.stock_quantity}</span>
}
