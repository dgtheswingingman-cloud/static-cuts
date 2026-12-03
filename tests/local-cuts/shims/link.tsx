import type React from "react";
export default function Link({ href, children, ...p }: { href: string; children?: React.ReactNode } & Record<string, unknown>) {
  return <a href={href} {...(p as object)}>{children}</a>;
}
