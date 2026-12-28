/**
 * Long-form copy for the industry pages: the problem, how Celra handles it, and what changes.
 * Keyed by the page href in lib/marketing-nav.ts. Pages without an entry show only the short copy.
 *
 * Copy rules: no invented numbers, no guaranteed results, no medical or financial claims,
 * no approval claims, and nothing that suggests cold DMs. Every step must match a feature that exists.
 */
export interface IndustryStory {
  /** The problem, in the customer's own words. */
  pains: [string, string, string]
  /** How Celra handles one comment, step by step. */
  flow: { title: string; body: string }[]
  /** What changes for the business. Outcomes, not promises. */
  results: [string, string, string]
  /** Short sample conversation shown on the page. Marked as a sample. */
  sample: { comment: string; dm: string }
}

export const INDUSTRY_STORIES: Record<string, IndustryStory> = {
  "/industries/coaches": {
    pains: [
      "A reel does well, hundreds of people comment, and you can reply to only a few before they lose interest.",
      "The same questions come again and again: fees, duration, timings, whether it suits a beginner.",
      "Leads who showed interest go quiet, and nobody follows up.",
    ],
    flow: [
      { title: "Someone comments", body: "A viewer comments a word like PROGRAM on your reel. Celra replies publicly and opens a DM." },
      { title: "The AI answers", body: "The AI Sales Agent answers questions about fees, duration and fit, using only the program details you wrote. If it does not know, it says a person will follow up." },
      { title: "The lead is qualified", body: "A few short questions find out the goal and level, and the lead gets a score." },
      { title: "Book or pay", body: "Serious leads get a booking request for a call or a free lesson, or a payment link on your own Razorpay account." },
      { title: "Follow up", body: "With their consent, the lead goes to WhatsApp through AiSend for reminders and follow-ups." },
    ],
    results: [
      "Every comment gets an answer, even at 2 AM.",
      "Your calls are with people who already know the fee and the fit.",
      "You see which reel brought each enquiry and each payment.",
    ],
    sample: { comment: "PROGRAM", dm: "Hi Riya! The 8-week program meets twice a week, online. Want me to share the fee and the next batch date?" },
  },

  "/industries/ecommerce": {
    pains: [
      "Every product reel fills up with “price?”, “size?” and “link please”, and answering each one by hand is impossible.",
      "People who asked in the comments never reach your store because the link came too late.",
      "You cannot tell which reel actually made sales.",
    ],
    flow: [
      { title: "Someone comments", body: "A viewer comments PRICE or LINK under a product reel. Celra replies publicly and sends a DM." },
      { title: "The details arrive", body: "The DM carries the price, sizes and a product card with a button to your store." },
      { title: "Questions get answered", body: "The AI Sales Agent answers follow-up questions about delivery, returns and stock from the details you wrote." },
      { title: "The order is placed", body: "Send a payment link on your own Razorpay account, or the order link to your store." },
      { title: "Sales are counted", body: "Paid orders are credited to the reel and the automation that started the chat." },
    ],
    results: [
      "Buyers get the link while they still want the product.",
      "Your team stops copying and pasting the same price all day.",
      "You know which reels sell, and you can make more like them.",
    ],
    sample: { comment: "PRICE", dm: "Hi Aman! This kurta is ₹1,499, sizes S to XXL. Tap below to see colours and order." },
  },

  "/industries/real-estate": {
    pains: [
      "Listing reels get many comments, but most are just curious, and agents waste time sorting them.",
      "Buyers ask for the brochure, the price range and the location, and wait hours for an answer.",
      "Details from Instagram never reach your CRM or your sales team in one place.",
    ],
    flow: [
      { title: "Someone comments", body: "A viewer comments DETAILS on a listing reel. Celra replies publicly and opens a DM." },
      { title: "The brochure arrives", body: "The DM sends the project brochure as a PDF and the key details for that listing." },
      { title: "Budget and need", body: "Short questions collect budget, preferred area and timeline. With consent, Celra takes the phone number." },
      { title: "Serious buyers rise up", body: "Each lead gets a score, so agents call the ready buyers first." },
      { title: "An agent takes over", body: "Hand the chat to an agent in the shared inbox, and send the lead to WhatsApp through AiSend for site-visit reminders." },
    ],
    results: [
      "Agents spend their day on buyers who are ready to visit.",
      "Every enquiry has budget, area and contact details in one place.",
      "You see which listing reel produced the most serious enquiries.",
    ],
    sample: { comment: "DETAILS", dm: "Hi Neha! Here is the brochure for the 2 and 3 BHK homes. What budget range are you looking at?" },
  },

  "/industries/salons": {
    pains: [
      "People ask the price of a service under your reel, and by the time you reply they have booked somewhere else.",
      "Your front desk spends hours sending the same menu and the same timings.",
      "Questions about treatments need a trained person, not a quick guess.",
    ],
    flow: [
      { title: "Someone comments", body: "A viewer comments BOOK or PRICE on your reel. Celra replies publicly and opens a DM." },
      { title: "The menu arrives", body: "The DM shares your service menu, prices, timings and location." },
      { title: "A booking request", body: "A short chat collects the service, preferred day and time, and a name." },
      { title: "Your team confirms", body: "The request lands in the shared inbox for your team to confirm, with a reminder if nobody has replied." },
      { title: "Anything medical goes to a person", body: "The AI answers only from the details you wrote and hands questions about treatments or health straight to your team." },
    ],
    results: [
      "Enquiries become booking requests while the person is still interested.",
      "Your front desk confirms bookings instead of typing the menu again.",
      "Health and treatment questions are always answered by your own staff.",
    ],
    sample: { comment: "BOOK", dm: "Hi Sana! Here is our menu and today's open slots. Which service would you like to book?" },
  },

  "/industries/education": {
    pains: [
      "Admission season brings a flood of comments about fees, batches and syllabus, and the counselling team cannot keep up.",
      "Parents and students wait for answers and enquire at another institute.",
      "You do not know which reel or campaign brought in admissions.",
    ],
    flow: [
      { title: "Someone comments", body: "A student or parent comments INFO on your reel. Celra replies publicly and opens a DM." },
      { title: "The AI answers", body: "The AI Sales Agent answers questions about fees, batches, timings and syllabus from the details you wrote, and says a counsellor will follow up when it does not know." },
      { title: "The prospectus arrives", body: "The DM sends the course prospectus as a PDF." },
      { title: "Demo or counselling", body: "Interested students request a demo class or a counselling call, and with consent share a phone number." },
      { title: "Follow up", body: "Leads go to WhatsApp through AiSend for batch reminders, and fee payments can go through a payment link." },
    ],
    results: [
      "Every enquiry gets an answer during the busiest weeks of the year.",
      "Counsellors call students who already have the prospectus and the fees.",
      "You see which reels and campaigns brought enquiries and admissions.",
    ],
    sample: { comment: "INFO", dm: "Hi Arjun! The next NEET batch starts on 5 July. Shall I send the prospectus with fees and timings?" },
  },
}
