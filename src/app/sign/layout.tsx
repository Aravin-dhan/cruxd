import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Thunai PDF Countersigner",
  description: "Client-side PDF countersigning tool for Thunai Associates LLP.",
  robots: { index: false, follow: false },
};

export default function SignLayout({ children }: { children: ReactNode }) {
  return children;
}
