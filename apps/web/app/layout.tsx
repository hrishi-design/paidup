export const metadata = { title: "PaidUp", description: "Open-source payment follow-ups for Indian businesses" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
