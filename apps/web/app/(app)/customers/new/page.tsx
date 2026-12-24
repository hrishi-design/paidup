"use client";
import { useRouter } from "next/navigation";
import { CustomerForm } from "@/components/customer-form";
import { api } from "@/lib/api";

export default function NewCustomerPage() {
  const router = useRouter();
  return (
    <>
      <h1>New customer</h1>
      <CustomerForm submit="Save customer" onSave={async (body) => {
        const c = await api("/customers", { body });
        router.push(`/customers/${c.id}`);
      }} />
    </>
  );
}
