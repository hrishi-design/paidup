"use client";
import { createContext, useContext } from "react";

export type Org = { id: string; name: string; is_demo: boolean; role: string };
export const OrgContext = createContext<{ org: Org; orgs: Org[] } | null>(null);
export const useOrg = () => useContext(OrgContext)!;
