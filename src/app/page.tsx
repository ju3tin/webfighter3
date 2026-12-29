import Link from "next/link";

export default function Home() {
  return (
    <main className="home">
      <h1>Fighter</h1>
      <p>Build a fighter that looks like you, then fight.</p>
      <nav>
        <Link href="/create">Character editor</Link>
        <Link href="/fight">Fight</Link>
        <Link href="/import">Import a GLB</Link>
      </nav>
    </main>
  );
}
