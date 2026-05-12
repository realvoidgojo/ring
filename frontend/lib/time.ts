/**
 * Returns the current Indian Standard Time (IST) Date object.
 * This uses the system clock but is intended to be used with IST formatting.
 */
export async function getInternetISTTime(): Promise<Date> {
  // To get a Date object that represents the current time, we just use new Date().
  // The timezone conversion happens when we format it or extract components.
  return new Date();
}

/**
 * Formats a Date object to a string representing IST.
 */
export function formatIST(date: Date): string {
  return date.toLocaleString("en-US", { 
    timeZone: "Asia/Kolkata", 
    weekday: 'long', 
    year: 'numeric', 
    month: 'long', 
    day: 'numeric', 
    hour: '2-digit', 
    minute: '2-digit' 
  });
}
