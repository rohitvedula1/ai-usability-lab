import Home from "../../page.tsx";

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-f0-9]{16}$/.test(id)) {
    return (
      <main id="main">
        <h1>Report not found</h1>
        <p>That report address is not valid.</p>
      </main>
    );
  }
  return <Home initialRunId={id} />;
}
