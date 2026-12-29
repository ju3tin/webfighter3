"use client";
import dynamic from "next/dynamic";

const Editor = dynamic(() => import("@/components/Editor"), { ssr: false, loading: () => <p style={{ padding: 20 }}>Loading editor…</p> });

export default function CreatePage() {
  return <Editor />;
}
