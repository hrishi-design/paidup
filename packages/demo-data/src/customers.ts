/**
 * Fictional customers of the fictional seller "Kaveri Packaging Pvt Ltd" (Pune).
 * Any resemblance to real businesses is coincidental. Contact details use the
 * reserved .example domain, and GSTINs use the obviously fake "ZZD" PAN prefix.
 */

export type Persona = "on_time" | "slightly_late" | "chronic" | "partial" | "ghost";

export interface CustomerSeed {
  name: string;
  city: string;
  state: string;
  contact: string;
  persona: Persona;
  termsDays: number;
  /** TDS rate this customer deducts when paying (percent), 0 if none. */
  tdsRate: number;
  /** Average taxable invoice value in rupees. */
  ticket: number;
}

export const CUSTOMERS: CustomerSeed[] = [
  { name: "Shree Ganesh Traders", city: "Pune", state: "27", contact: "Ravi Kulkarni", persona: "slightly_late", termsDays: 30, tdsRate: 0, ticket: 85000 },
  { name: "Acme Retail Pvt Ltd", city: "Mumbai", state: "27", contact: "Neha Shah", persona: "on_time", termsDays: 30, tdsRate: 2, ticket: 150000 },
  { name: "Bluestone Foods LLP", city: "Bengaluru", state: "29", contact: "Arjun Rao", persona: "on_time", termsDays: 45, tdsRate: 0.1, ticket: 220000 },
  { name: "Annapurna Sweets & Snacks", city: "Nagpur", state: "27", contact: "Meera Deshpande", persona: "slightly_late", termsDays: 15, tdsRate: 0, ticket: 40000 },
  { name: "Kalinga Agro Exports", city: "Bhubaneswar", state: "21", contact: "Subhashree Mohanty", persona: "chronic", termsDays: 45, tdsRate: 1, ticket: 180000 },
  { name: "Sahyadri Dairy Products", city: "Kolhapur", state: "27", contact: "Sanjay Patil", persona: "on_time", termsDays: 30, tdsRate: 0, ticket: 95000 },
  { name: "Neelkanth Pharma Distributors", city: "Ahmedabad", state: "24", contact: "Hetal Mehta", persona: "chronic", termsDays: 60, tdsRate: 2, ticket: 260000 },
  { name: "Coastal Spice Company", city: "Kochi", state: "32", contact: "Thomas Varghese", persona: "slightly_late", termsDays: 30, tdsRate: 0, ticket: 70000 },
  { name: "Ganga Organics Pvt Ltd", city: "Varanasi", state: "09", contact: "Alok Tiwari", persona: "partial", termsDays: 30, tdsRate: 0, ticket: 120000 },
  { name: "Deccan Electronics", city: "Hyderabad", state: "36", contact: "Kiran Reddy", persona: "on_time", termsDays: 30, tdsRate: 2, ticket: 175000 },
  { name: "Marwar Handicrafts", city: "Jodhpur", state: "08", contact: "Pooja Rathore", persona: "ghost", termsDays: 30, tdsRate: 0, ticket: 60000 },
  { name: "Brahmaputra Tea Co", city: "Guwahati", state: "18", contact: "Rituparna Baruah", persona: "slightly_late", termsDays: 45, tdsRate: 0, ticket: 130000 },
  { name: "Chettinad Home Essentials", city: "Chennai", state: "33", contact: "Lakshmi Narayanan", persona: "on_time", termsDays: 30, tdsRate: 0, ticket: 55000 },
  { name: "Sunrise Cosmetics LLP", city: "Indore", state: "23", contact: "Rohit Jain", persona: "chronic", termsDays: 30, tdsRate: 0, ticket: 90000 },
  { name: "Himalayan Naturals", city: "Dehradun", state: "05", contact: "Ankita Negi", persona: "slightly_late", termsDays: 30, tdsRate: 0, ticket: 45000 },
  { name: "Lotus Stationery Mart", city: "Kolkata", state: "19", contact: "Debjit Sen", persona: "on_time", termsDays: 15, tdsRate: 0, ticket: 30000 },
  { name: "Pinkcity Garments", city: "Jaipur", state: "08", contact: "Vikram Singh", persona: "ghost", termsDays: 45, tdsRate: 0, ticket: 110000 },
  { name: "Malabar Cashew Works", city: "Kollam", state: "32", contact: "Anitha Pillai", persona: "slightly_late", termsDays: 30, tdsRate: 1, ticket: 160000 },
  { name: "Indus Hardware Stores", city: "Ludhiana", state: "03", contact: "Gurpreet Gill", persona: "chronic", termsDays: 30, tdsRate: 0, ticket: 75000 },
  { name: "Konkan Seafoods Pvt Ltd", city: "Ratnagiri", state: "27", contact: "Prasad Sawant", persona: "partial", termsDays: 45, tdsRate: 2, ticket: 200000 },
  { name: "Vindhya Paper Mills", city: "Jabalpur", state: "23", contact: "Shalini Dubey", persona: "on_time", termsDays: 30, tdsRate: 0.1, ticket: 240000 },
  { name: "Rajdhani Kitchenware", city: "New Delhi", state: "07", contact: "Aman Malhotra", persona: "slightly_late", termsDays: 30, tdsRate: 0, ticket: 65000 },
  { name: "Godavari Bottling Co", city: "Rajahmundry", state: "37", contact: "Srinivas Murthy", persona: "chronic", termsDays: 45, tdsRate: 0, ticket: 140000 },
  { name: "Nilgiri Bakers", city: "Coimbatore", state: "33", contact: "Divya Krishnan", persona: "on_time", termsDays: 15, tdsRate: 0, ticket: 25000 },
  { name: "Saffron Hospitality Pvt Ltd", city: "Gurugram", state: "06", contact: "Karan Bhatia", persona: "ghost", termsDays: 30, tdsRate: 0, ticket: 190000 },
];

export const SELLER = {
  name: "Kaveri Packaging Pvt Ltd",
  shortName: "Kaveri Packaging",
  state: "27",
  city: "Pune",
  address: "Plot 14, MIDC Bhosari, Pune 411026, Maharashtra (fictional)",
  udyam: "UDYAM-MH-00-0000000",
  category: "small" as const,
  paymentDetails: "Demo Bank, A/c 000000000000, IFSC DEMO0000001 | UPI: kaveri@demo",
  fromName: "Accounts, Kaveri Packaging",
  replyTo: "accounts@kaveri-packaging.example",
};

export const PRODUCTS = [
  "3-ply corrugated boxes", "5-ply corrugated boxes", "Printed mono cartons", "Food-grade paper bags",
  "Bubble wrap rolls", "Stretch film rolls", "Custom printed shipping boxes", "Kraft paper tape",
] as const;
