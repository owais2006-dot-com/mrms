import { PageHeader, Card, EmptyState } from '../components/ui';
export default function ComingSoon({ title }: { title: string }) {
  return <><PageHeader title={title} /><Card><EmptyState title="Not built yet" text="This module is scheduled in the development roadmap and is intentionally not shown as a working screen until it is complete." /></Card></>;
}
