import { Link } from "react-router";
import { PageHeader, btn } from "../components/ui";

export function NotFoundPage() {
  return (
    <div>
      <PageHeader title="Page not found" subtitle="There's nothing at this address." />
      <Link to="/" className={btn.primary}>
        Back to Today
      </Link>
    </div>
  );
}
