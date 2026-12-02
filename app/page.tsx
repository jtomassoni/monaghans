import Link from 'next/link';
import Image from 'next/image';
import { prisma } from '@/lib/prisma';
import ImageCarousel from '@/components/image-carousel';
import Footer from '@/components/footer';
import HeroImage from '@/components/hero-image';
import { orderingRedirectPath } from '@/lib/ordering-partners';
import { getMountainTimeToday, getMountainTimeTomorrow, getMountainTimeWeekday, getMountainTimeNow, getMountainTimeDateString, parseMountainTimeDate } from '@/lib/timezone';
import { isFoodSpecialActiveOnDate } from '@/lib/food-specials';
import { getRecurringEventOccurrences } from '@/lib/recurring-event-occurrences';
import { startOfDay, endOfDay } from 'date-fns';
import { FaCalendarAlt, FaUtensils, FaBeer } from 'react-icons/fa';
import type { Metadata } from 'next';
import FootballGameHeroTile from '@/components/football-game-hero-tile';
import SportsBarSection from '@/components/sports-bar-section';
import { eventPublicDescription, findUpcomingFootballGame, houseMealFromEvent, isFootballGameEvent } from '@/lib/football-games';
import { isTvGameEvent } from '@/lib/tv-game-schedule';
import { HOME_DESCRIPTION, HOME_KEYWORDS, HOME_TITLE, publicPageMetadata } from '@/lib/seo';

export const metadata: Metadata = publicPageMetadata({
  title: HOME_TITLE,
  description: HOME_DESCRIPTION,
  keywords: HOME_KEYWORDS,
  path: '/',
});

// Force dynamic rendering to prevent caching - we need fresh data for today's specials
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function HomePage() {
  // Use Mountain Time for all date calculations
  const today = getMountainTimeToday();
  const tomorrowStart = getMountainTimeTomorrow();
  const now = getMountainTimeNow();
  const todayDateStr = getMountainTimeDateString(today);

  // Fetch homepage data in parallel (same pattern as /menu). Sequential awaits
  // on serverless can burn the whole function budget before render starts.
  const [
    allEvents,
    hoursSetting,
    contactSetting,
    heroSetting,
    aboutSetting,
    gallerySetting,
    allFoodSpecials,
    allDrinkSpecials,
  ] = await Promise.all([
    prisma.event.findMany({
      where: { isActive: true },
      orderBy: { startDateTime: 'asc' },
    }),
    prisma.setting.findUnique({ where: { key: 'hours' } }),
    prisma.setting.findUnique({ where: { key: 'contact' } }),
    prisma.setting.findUnique({ where: { key: 'homepageHero' } }),
    prisma.setting.findUnique({ where: { key: 'homepageAbout' } }),
    prisma.setting.findUnique({ where: { key: 'homepageGallery' } }),
    prisma.special.findMany({
      where: { isActive: true, type: 'food' },
    }),
    prisma.special.findMany({
      where: { isActive: true, type: 'drink' },
    }),
  ]);

  // Today's events for the hero: any one-time or recurring occurrence on today's
  // Mountain Time calendar date. Shown all day as "Upcoming" (morning included),
  // and kept until the occurrence ends (or end of day if it has no end time).
  const todaysOneTimeEvents = allEvents.filter(event => {
    if (event.recurrenceRule) return false; // Skip recurring events here
    const eventDateStr = getMountainTimeDateString(new Date(event.startDateTime));
    return eventDateStr === todayDateStr;
  });

  const todaysRecurringOccurrences = allEvents
    .filter(event => event.recurrenceRule)
    .flatMap(event => getRecurringEventOccurrences(event, today, tomorrowStart))
    .filter((occurrence) => {
      const occurrenceDateStr = getMountainTimeDateString(new Date(occurrence.startDateTime));
      return occurrenceDateStr === todayDateStr;
    });

  const todaysEvents = [...todaysOneTimeEvents, ...todaysRecurringOccurrences]
    .filter((event) => {
      if (event.endDateTime) {
        return new Date(event.endDateTime).getTime() >= now.getTime();
      }
      // No end time: keep on the hero for the rest of the calendar day
      return true;
    })
    .sort((a, b) => new Date(a.startDateTime).getTime() - new Date(b.startDateTime).getTime());

  const upcomingFootballGame = findUpcomingFootballGame(allEvents, now);
  const heroTodaysEvents = todaysEvents.filter(
    (event) => !isFootballGameEvent(event) && !isTvGameEvent(event)
  );

  // Get upcoming events (one-time events + recurring occurrences, starting from now)
  const futureDate = new Date(now);
  futureDate.setMonth(futureDate.getMonth() + 3); // Look ahead 3 months for recurring events

  const upcomingOneTimeEvents = allEvents.filter(event => {
    if (event.recurrenceRule) return false;
    const eventDate = new Date(event.startDateTime);
    return eventDate >= now;
  });

  const upcomingRecurringOccurrences = allEvents
    .filter(event => event.recurrenceRule)
    .flatMap(event => getRecurringEventOccurrences(event, now, futureDate))
    .filter(occurrence => {
      // Filter to only include occurrences that are now or in the future
      const occurrenceDate = new Date(occurrence.startDateTime);
      return occurrenceDate >= now;
    });

  // Keep bar events (poker, etc.) in the homepage preview; TV-game season
  // imports live on /events so they don't crowd out everything else.
  const upcomingEvents = [...upcomingOneTimeEvents, ...upcomingRecurringOccurrences]
    .filter((event) => !isTvGameEvent(event))
    .sort((a, b) => new Date(a.startDateTime).getTime() - new Date(b.startDateTime).getTime())
    .slice(0, 3);

  const upcomingTvGames = [...todaysOneTimeEvents]
    .filter((event) => {
      if (!isTvGameEvent(event)) return false;
      if (getMountainTimeDateString(new Date(event.startDateTime)) !== todayDateStr) return false;
      if (event.endDateTime && new Date(event.endDateTime).getTime() < now.getTime()) return false;
      return true;
    })
    .sort((a, b) => new Date(a.startDateTime).getTime() - new Date(b.startDateTime).getTime());

  // Fetch today's specials using Mountain Time
  const todayName = getMountainTimeWeekday();

  // Show food specials active today. Supports both weekly recurring specials
  // (appliesOn, e.g. Taco Tuesday) and date-based specials. See
  // lib/food-specials.ts for the shared recurrence logic used across all surfaces.
  const todaysFoodSpecials = allFoodSpecials.filter((special) =>
    isFoodSpecialActiveOnDate(special, today)
  );

  let todaysDrinkSpecial = null;
  for (const special of allDrinkSpecials) {
    // Parse appliesOn if it exists
    let appliesOn: string[] = [];
    try {
      if (special.appliesOn) {
        appliesOn = typeof special.appliesOn === 'string' 
          ? JSON.parse(special.appliesOn) 
          : special.appliesOn;
        if (!Array.isArray(appliesOn)) {
          appliesOn = [];
        }
        // Normalize day names (trim whitespace, ensure proper case)
        appliesOn = appliesOn.map(day => day.trim()).filter(day => day.length > 0);
      }
    } catch {
      // Invalid JSON, skip
      appliesOn = [];
    }

    // Parse dates as Mountain Time dates (not UTC) to prevent day shifts
    let startDateStr: string | null = null;
    let endDateStr: string | null = null;
    
    if (special.startDate) {
      const startDateValue = special.startDate as string | Date;
      startDateStr = typeof startDateValue === 'string' 
        ? startDateValue.split('T')[0] 
        : getMountainTimeDateString(startDateValue);
    }
    
    if (special.endDate) {
      const endDateValue = special.endDate as string | Date;
      endDateStr = typeof endDateValue === 'string' 
        ? endDateValue.split('T')[0] 
        : getMountainTimeDateString(endDateValue);
    }
    
    const startDate = startDateStr ? parseMountainTimeDate(startDateStr) : null;
    const endDate = endDateStr ? parseMountainTimeDate(endDateStr) : null;

    // If weekly recurring days are set
    if (appliesOn.length > 0) {
      // Check if today matches a recurring day (case-insensitive comparison)
      const matchesDay = appliesOn.some(day => 
        day.toLowerCase() === todayName.toLowerCase()
      );
      
      if (matchesDay) {
        // Weekly recurring specials: check day match AND date range if set
        let isInDateRange = true;
        
        // Check if we're past the start date (if set) - use Date comparison
        if (startDate) {
          if (today < startOfDay(startDate)) {
            isInDateRange = false;
          }
        }
        
        // Check if we're before the end date (if set) - use Date comparison
        if (endDate && isInDateRange) {
          if (today > endOfDay(endDate)) {
            isInDateRange = false;
          }
        }
        
        if (isInDateRange) {
          todaysDrinkSpecial = special;
          break;
        }
      }
    } else if (startDateStr && startDate) {
      // Date-based special (no weekly recurring)
      // Use Date objects with startOfDay/endOfDay for accurate comparison (same as menu page)
      const effectiveEndDate = endDate || startDate;
      const start = startOfDay(startDate);
      const end = endOfDay(effectiveEndDate);
      
      // Check if today is within the date range
      if (today >= start && today <= end) {
        todaysDrinkSpecial = special;
        break;
      }
    }
  }

  let hours: any = {};
  let contact: any = {};
  let hero: any = {};
  let about: any = {};
  let gallery: any = {};
  try {
    hours = hoursSetting ? JSON.parse(hoursSetting.value) : {};
    contact = contactSetting ? JSON.parse(contactSetting.value) : {};
    hero = heroSetting ? JSON.parse(heroSetting.value) : {};
    about = aboutSetting ? JSON.parse(aboutSetting.value) : {};
    gallery = gallerySetting ? JSON.parse(gallerySetting.value) : {};
  } catch {}

  const aboutTitle =
    about.title && about.title !== "A Neighborhood Institution"
      ? about.title
      : "Since 1892";

  // Happy hour is hardcoded - always the same, shown every day
  const happyHour = {
    title: 'Buy One Get One',
    description: 'BOGO on your first round — wine, well & drafts',
    times: '10am-12pm & 4pm-7pm',
    boast: 'Cheapest beers in Denver',
    domesticDrafts: 'Bud, Bud Light & Coors Light drafts $3',
  };
  const shouldShowHappyHour = true;

  const formatHours = () => {
    const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    
    if (!hours || Object.keys(hours).length === 0) {
      return 'Open Daily';
    }

    // Get today's day name in Mountain Time
    const mtToday = getMountainTimeNow();
    const mtDayName = mtToday.toLocaleDateString('en-US', { 
      weekday: 'long',
      timeZone: 'America/Denver'
    }).toLowerCase();
    const todayDay = days.find(day => dayNames[days.indexOf(day)].toLowerCase() === mtDayName) || days[0];
    const todayHours = hours[todayDay];
    
    if (todayHours) {
      const formatTime = (time: string) => {
        const [hours, minutes] = time.split(':');
        const hour = parseInt(hours);
        const ampm = hour >= 12 ? 'PM' : 'AM';
        const displayHour = hour > 12 ? hour - 12 : hour === 0 ? 12 : hour;
        return `${displayHour}:${minutes} ${ampm}`;
      };
      return `Today: ${formatTime(todayHours.open)} - ${formatTime(todayHours.close)}`;
    }
    
    return 'Open Daily';
  };

  // Hero image is always the hero pic
  const getHeroImage = () => {
    return '/pics/hero.png';
  };

  // Collect all available content for dynamic display
  // Happy hour lives in its own dedicated section below the hero.
  const allContent = [
    ...heroTodaysEvents,
    ...todaysFoodSpecials,
    ...(todaysDrinkSpecial ? [todaysDrinkSpecial] : []),
  ];

  // Calculate total number of items for dynamic grid layout
  const totalItems = heroTodaysEvents.length + todaysFoodSpecials.length + (todaysDrinkSpecial ? 1 : 0);
  
  // Determine grid columns and max width based on number of items
  const getGridCols = () => {
    if (totalItems === 0) return { cols: 'grid-cols-1', maxWidth: 'max-w-6xl' };
    if (totalItems === 1) return { cols: 'grid-cols-1', maxWidth: 'max-w-md' };
    if (totalItems === 2) return { cols: 'grid-cols-1 md:grid-cols-2', maxWidth: 'max-w-4xl' };
    if (totalItems === 3) return { cols: 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3', maxWidth: 'max-w-6xl' };
    // 4 or more items
    return { cols: 'grid-cols-1 md:grid-cols-2 lg:grid-cols-4', maxWidth: 'max-w-6xl' };
  };
  
  const gridConfig = getGridCols();

  return (
    <main id="main-content" className="min-h-screen bg-[var(--color-background)] text-[var(--color-foreground)] scroll-smooth" role="main" aria-label="Main content">
      {/* Hero Section */}
      <section aria-label="Hero section" className="relative min-h-screen w-full">
        <div className="absolute inset-0 z-0 overflow-hidden">
          <HeroImage
            src={getHeroImage()}
            alt="Monaghan's Bar and Grill"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/50 to-black/80" />
        </div>
        <div className="relative z-10 container mx-auto px-4 sm:px-6 lg:px-8 pt-20 pb-10 sm:py-12 lg:py-16 flex flex-col min-h-screen justify-start sm:justify-center">
          {/* Welcome Title */}
          <div className="text-center mb-4 sm:mb-8 lg:mb-10 max-w-6xl mx-auto w-full">
            <h1 className="text-3xl sm:text-5xl md:text-6xl lg:text-7xl xl:text-8xl font-bold text-white mb-2 sm:mb-5 lg:mb-6 drop-shadow-lg leading-tight">
              {hero?.title || "Monaghan's"}
            </h1>
            {hero?.tagline && (
              <p className="text-lg sm:text-2xl md:text-3xl lg:text-4xl text-white/90 drop-shadow-md mb-2 sm:mb-4 font-semibold">
                {hero.tagline}
              </p>
            )}
            {!hero?.tagline && (
              <p className="text-lg sm:text-2xl md:text-3xl lg:text-4xl text-white/90 drop-shadow-md mb-2 sm:mb-4 font-semibold">
                Bar & Grill
              </p>
            )}
            {hero?.subtitle && (
              <p className="text-sm sm:text-lg md:text-xl lg:text-2xl text-white/80 drop-shadow-md">
                {hero.subtitle}
              </p>
            )}
            {!hero?.subtitle && (
              <p className="text-sm sm:text-lg md:text-xl lg:text-2xl text-white/80 drop-shadow-md max-w-4xl mx-auto">
                Established 1892 • Denver's Second-Oldest Bar • Minority Woman Owned
              </p>
            )}
          </div>
          
          {/* Primary CTAs — kept above the fold, matching pill buttons */}
          <div className="flex flex-wrap justify-center gap-2 sm:gap-3 max-w-6xl mx-auto w-full mb-3 sm:mb-6">
            <Link
              href={orderingRedirectPath('online-ordering')}
              className="group inline-flex w-full items-center justify-center gap-2 rounded-full px-8 py-3 sm:px-10 sm:py-4 text-base sm:text-lg font-bold transition-all hover:scale-105 bg-[var(--color-accent)] hover:bg-[var(--color-accent-dark)] shadow-lg hover:shadow-xl sm:w-auto text-white"
            >
              Order Pickup
            </Link>
            <Link
              href="/private-events"
              className="group inline-flex w-full items-center justify-center gap-2 rounded-full px-8 py-3 sm:px-10 sm:py-4 text-base sm:text-lg font-bold transition-all hover:scale-105 bg-[var(--color-accent)] hover:bg-[var(--color-accent-dark)] shadow-lg hover:shadow-xl sm:w-auto text-white"
            >
              Private Events & Dining
            </Link>
            <Link
              href="/menu"
              className="group inline-flex w-full items-center justify-center gap-2 rounded-full border-2 border-white/30 px-6 py-2.5 sm:px-8 sm:py-3 text-sm sm:text-base font-semibold transition-all hover:scale-105 bg-white/10 backdrop-blur-sm hover:border-white/50 hover:bg-white/20 sm:w-auto text-white"
            >
              <svg className="w-4 h-4 sm:w-5 sm:h-5 group-hover:rotate-12 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
              </svg>
              View Menu
            </Link>
          </div>
          
          {upcomingFootballGame && (
            <FootballGameHeroTile
              title={upcomingFootballGame.title}
              startDateTime={upcomingFootballGame.startDateTime}
              now={now}
              houseMeal={houseMealFromEvent(upcomingFootballGame)}
            />
          )}

          {/* Compact Grid Layout for Specials and Events */}
          {totalItems > 0 ? (
            <div className={`grid ${gridConfig.cols} gap-2.5 sm:gap-4 mb-3 sm:mb-6 ${gridConfig.maxWidth} mx-auto w-full`}>
            {/* Today's upcoming events — shown all day in the hero until each occurrence ends */}
            {heroTodaysEvents.map((event, index) => {
              const startMs = new Date(event.startDateTime).getTime();
              const hasStarted = startMs <= now.getTime();
              const timeLabel = new Date(event.startDateTime).toLocaleTimeString('en-US', {
                hour: 'numeric',
                minute: '2-digit',
                timeZone: 'America/Denver',
              });

              return (
                <div 
                  key={`${event.id}-${event.startDateTime}-${index}`} 
                  className="group relative rounded-xl sm:rounded-2xl p-2.5 sm:p-4 border-l-4 border-purple-400 shadow-xl hover:shadow-2xl hover:shadow-purple-500/20 overflow-hidden"
                >
                  {/* Solid background layer for maximum opacity */}
                  <div className="absolute inset-0 bg-purple-900 rounded-xl sm:rounded-2xl"></div>
                  {/* Gradient overlay */}
                  <div className="absolute inset-0 bg-gradient-to-br from-purple-900/98 via-purple-800/98 to-indigo-900/98 backdrop-blur-md rounded-xl sm:rounded-2xl"></div>
                  {/* Decorative pattern overlay */}
                  <div className="absolute inset-0 opacity-10">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-purple-400/20 rounded-full blur-3xl"></div>
                    <div className="absolute bottom-0 left-0 w-24 h-24 bg-indigo-400/20 rounded-full blur-2xl"></div>
                  </div>
                  <div className="relative flex items-start gap-2.5 sm:gap-3">
                    <div className="p-2 sm:p-2.5 bg-purple-500/50 rounded-lg sm:rounded-xl flex-shrink-0 group-hover:scale-110 group-hover:rotate-3 transition-all duration-300 shadow-lg ring-2 ring-purple-300/30">
                      <FaCalendarAlt className="w-4 h-4 sm:w-6 sm:h-6 text-white" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <span className="text-purple-300 text-[9px] sm:text-xs font-bold uppercase tracking-wider block">
                        {hasStarted ? 'Happening Now' : 'Upcoming'}
                      </span>
                      <h3 className="text-sm sm:text-lg font-bold text-white leading-tight drop-shadow-sm break-words">
                        {event.title}
                      </h3>
                      {event.description && (
                        <p className="text-purple-50/90 text-[11px] sm:text-sm leading-snug break-words">
                          {event.description}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-purple-100 text-[10px] sm:text-xs font-semibold whitespace-nowrap flex-shrink-0">
                      <svg className="w-3 h-3 sm:w-4 sm:h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <span>{timeLabel}</span>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Food Specials */}
            {todaysFoodSpecials.map((special, index) => (
              <div 
                key={`food-special-${special.id}-${index}`}
                className="group relative bg-gradient-to-br from-orange-900/70 via-red-800/60 to-pink-900/70 backdrop-blur-md rounded-xl sm:rounded-2xl p-2.5 sm:p-4 border-l-4 border-orange-400 shadow-xl overflow-hidden"
              >
                {/* Decorative pattern overlay */}
                <div className="absolute inset-0 opacity-20">
                  <div className="absolute top-2 right-2 w-20 h-20 bg-orange-500 rounded-full blur-2xl"></div>
                  <div className="absolute bottom-2 left-2 w-16 h-16 bg-red-500 rounded-full blur-xl"></div>
                </div>
                <div className="relative flex items-start gap-2.5 sm:gap-3">
                  <div className="p-2 sm:p-2.5 bg-orange-500/60 rounded-lg sm:rounded-xl flex-shrink-0 shadow-lg ring-2 ring-orange-400/30">
                    <FaUtensils className="w-4 h-4 sm:w-6 sm:h-6 text-white" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="text-orange-300 text-[9px] sm:text-xs font-bold uppercase tracking-wider block">
                      Food Special
                    </span>
                    <h3 className="text-sm sm:text-lg font-bold text-white leading-tight drop-shadow-sm break-words">
                      {special.title}
                    </h3>
                    {special.description && (
                      <p className="text-orange-50/90 text-[11px] sm:text-sm leading-snug break-words">
                        {special.description}
                      </p>
                    )}
                    {special.priceNotes && (
                      <p className="text-orange-100 text-xs sm:text-sm font-bold break-words mt-0.5">
                        {special.priceNotes}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            ))}

            {/* Drink Special */}
            {todaysDrinkSpecial && (
              <div className="group relative bg-slate-900/70 backdrop-blur-md rounded-xl sm:rounded-2xl p-2.5 sm:p-4 border-l-4 border-blue-400 shadow-xl overflow-hidden">
                {/* Animated background circles */}
                <div className="absolute inset-0 opacity-20">
                  <div className="absolute top-2 right-2 w-20 h-20 bg-blue-500 rounded-full blur-2xl"></div>
                  <div className="absolute bottom-2 left-2 w-16 h-16 bg-cyan-500 rounded-full blur-xl"></div>
                </div>
                <div className="relative flex items-start gap-2.5 sm:gap-3">
                  <div className="p-2 sm:p-2.5 bg-blue-500/60 rounded-lg sm:rounded-xl flex-shrink-0 shadow-lg ring-2 ring-blue-400/30">
                    <FaBeer className="w-4 h-4 sm:w-6 sm:h-6 text-white" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="text-blue-300 text-[9px] sm:text-xs font-bold uppercase tracking-wider block">
                      Drink Special
                    </span>
                    <h3 className="text-sm sm:text-lg font-bold text-white leading-tight drop-shadow-sm break-words">
                      {todaysDrinkSpecial.title}
                    </h3>
                    {todaysDrinkSpecial.description && (
                      <p className="text-blue-50/90 text-[11px] sm:text-sm leading-snug break-words">
                        {todaysDrinkSpecial.description}
                      </p>
                    )}
                    {todaysDrinkSpecial.priceNotes && (
                      <p className="text-blue-100 text-xs sm:text-sm font-bold break-words mt-0.5">
                        {todaysDrinkSpecial.priceNotes}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Happy hour has its own dedicated section below the hero */}
          </div>
          ) : !upcomingFootballGame ? (
            <div className="mb-4 sm:mb-6 max-w-6xl mx-auto w-full">
              <div className="bg-gradient-to-br from-gray-900/70 via-gray-800/60 to-gray-900/70 backdrop-blur-md rounded-2xl p-6 sm:p-8 border-l-4 border-gray-500 shadow-xl text-center">
                <p className="text-gray-300 text-sm sm:text-base">
                  Check back soon for today&apos;s specials and events!
                </p>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* Happy Hour Section — glowing neon bar sign, distinct from the hero specials tiles */}
      {shouldShowHappyHour && (
        <section
          aria-label="Happy hour"
          className="relative overflow-hidden bg-neutral-950 py-16 sm:py-20 px-4"
        >
          {/* subtle brick-toned vignette behind the sign */}
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,_rgba(16,185,129,0.12),_transparent_70%)]" />

          <div className="relative mx-auto max-w-3xl">
            {/* neon tube frame */}
            <div className="relative rounded-[2rem] border-2 border-emerald-400/70 px-6 py-10 text-center shadow-[0_0_20px_rgba(52,211,153,0.5),inset_0_0_20px_rgba(52,211,153,0.25)] sm:px-12 sm:py-12">
              {/* top marquee label */}
              <p className="text-xs sm:text-sm font-semibold uppercase tracking-[0.5em] text-emerald-300/90 [text-shadow:0_0_8px_rgba(52,211,153,0.9)]">
                Every&nbsp;Day
              </p>

              {/* main neon headline */}
              <h2 className="mt-4 font-serif text-5xl sm:text-6xl md:text-7xl italic leading-none text-emerald-50 [text-shadow:0_0_10px_rgba(52,211,153,0.9),0_0_30px_rgba(16,185,129,0.7),0_0_60px_rgba(16,185,129,0.4)]">
                Happy Hour
              </h2>

              <p className="mt-4 text-xs sm:text-sm font-semibold uppercase tracking-[0.35em] text-amber-200 [text-shadow:0_0_8px_rgba(251,191,36,0.85)]">
                {happyHour.boast}
              </p>
              <p className="mt-2 text-sm sm:text-base font-medium tracking-wide text-amber-100/80">
                {happyHour.domesticDrafts}
              </p>

              {/* offer */}
              <p className="mt-5 text-2xl sm:text-3xl font-black uppercase tracking-wide text-white [text-shadow:0_0_10px_rgba(255,255,255,0.4)]">
                {happyHour.title}
              </p>
              {happyHour.description && (
                <p className="mt-2 text-sm sm:text-base font-medium tracking-wide text-emerald-100/70">
                  {happyHour.description}
                </p>
              )}

              {/* glowing divider */}
              <div className="mx-auto my-7 h-px w-24 bg-emerald-400/70 shadow-[0_0_10px_rgba(52,211,153,0.9)]" />

              {/* times */}
              {happyHour.times && (
                <div className="inline-flex items-center gap-3 text-emerald-100">
                  <FaBeer className="h-6 w-6 text-emerald-300 [filter:drop-shadow(0_0_6px_rgba(52,211,153,0.9))]" />
                  <span className="text-xl sm:text-2xl font-bold tracking-wide [text-shadow:0_0_10px_rgba(52,211,153,0.7)]">
                    {happyHour.times}
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      <SportsBarSection
        address={contact.address}
        city={contact.city}
        state={contact.state}
        zip={contact.zip}
        phone={contact.phone}
      />

      {/* About Section */}
      <section id="about" aria-label="About section" className="py-20 md:py-32 px-4 bg-gradient-to-b from-gray-50 via-white to-gray-50 dark:from-black dark:via-gray-900 dark:to-black">
        <div className="max-w-4xl mx-auto">
          <div className="text-center mb-12">
            <h2 className="text-5xl md:text-6xl font-bold mb-4 text-gray-900 dark:text-white">{aboutTitle}</h2>
            <div className="w-24 h-1 bg-[var(--color-accent)] mx-auto mb-8"></div>
          </div>
          
          <div className="space-y-6 text-lg md:text-xl text-gray-700 dark:text-gray-300 leading-relaxed">
            {about.paragraph1 ? (
              <p>
                {about.paragraph1}
              </p>
            ) : (
              <p>
                Since 1892, Monaghan&apos;s has been the heart of the Sheridan neighborhood—Denver&apos;s second-oldest bar and a true local landmark. For over 130 years, we&apos;ve been where neighbors gather, stories are shared, and traditions are made.
              </p>
            )}
            
            {about.paragraph2Title ? (
              <p className="text-gray-900 dark:text-white font-semibold">
                {about.paragraph2Title}
              </p>
            ) : (
              <p className="text-gray-900 dark:text-white font-semibold">
                A Woman-Owned Legacy
              </p>
            )}
            
            {about.paragraph2 ? (
              <p>
                {about.paragraph2}
              </p>
            ) : (
              <p>
                After over a decade of dedicated service behind the bar, our owner purchased Monaghan&apos;s, continuing a legacy of community, hospitality, and genuine neighborhood spirit. We&apos;re proud to carry forward the traditions that make this place special.
              </p>
            )}
            
            {about.paragraph3 ? (
              <p>
                {about.paragraph3}
              </p>
            ) : (
              <p>
                From our famous Green Chili to our daily BOGO Happy Hour, from catching the game to enjoying live music, Monaghan&apos;s is where great food, cold drinks, and warm community come together.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Gallery Carousel */}
      <section id="gallery" aria-label="Gallery section" className="py-16 md:py-24 px-3 sm:px-4 md:px-6 lg:px-8 bg-white dark:bg-gray-900">
        <div className="max-w-6xl mx-auto">
          <h2 className="text-4xl md:text-5xl font-bold mb-12 text-center text-gray-900 dark:text-white">{gallery.title || "Inside Monaghan's"}</h2>
          <ImageCarousel />
        </div>
      </section>

      {/* Private Events Section */}
      <section id="private-events" aria-label="Private events section" className="py-16 md:py-24 px-3 sm:px-4 md:px-6 lg:px-8 bg-gradient-to-br from-slate-50 via-white to-slate-50 dark:from-slate-950 dark:via-gray-900 dark:to-slate-950">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-12">
            <h2 className="text-4xl md:text-5xl font-bold mb-4 text-gray-900 dark:text-white">Private Events & Private Dining</h2>
            <div className="w-24 h-1 bg-gradient-to-r from-[var(--color-accent)] to-purple-600 mx-auto mb-8"></div>
          </div>

          {/* Two Column Layout */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-12 items-center mb-8">
            {/* Image Column */}
            <div className="relative aspect-[4/3] rounded-2xl overflow-hidden border-2 border-slate-200 dark:border-slate-700 shadow-xl">
              <Image
                src="/pics/hero.png"
                alt="Monaghan's Bar private event space"
                fill
                className="object-cover"
                unoptimized={true}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/20 via-transparent to-transparent"></div>
            </div>

            {/* Text Column */}
            <div className="space-y-6">
              <p className="text-lg md:text-xl text-gray-700 dark:text-gray-300 leading-relaxed">
                Host your special occasion at Monaghan&apos;s Bar. Perfect for Christmas parties, corporate events, private dining, post-wedding celebrations, birthdays, anniversaries, and memorial services.
              </p>
              <p className="text-base md:text-lg text-gray-600 dark:text-gray-400 leading-relaxed">
                Our flexible 2,400 sq ft space accommodates 50-120 guests with full-service bar, 8 HD TVs, and customizable catering options. Contact us to discuss your event needs and create a custom package.
              </p>
              <div className="pt-4">
                <Link
                  href="/private-events"
                  className="group inline-flex items-center gap-2 px-8 py-4 bg-[var(--color-accent)] hover:bg-[var(--color-accent-dark)] text-white rounded-lg transition-all shadow-lg hover:shadow-xl hover:scale-105 cursor-pointer font-semibold text-lg"
                >
                  <span>Learn More About Private Events</span>
                  <svg className="w-5 h-5 group-hover:translate-x-1 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {upcomingTvGames.length > 0 && (
        <section
          id="games-on"
          aria-labelledby="games-on-heading"
          className="py-12 md:py-16 px-3 sm:px-4 md:px-6 lg:px-8 bg-slate-950"
        >
          <div className="max-w-6xl mx-auto">
            <div className="text-center mb-8">
              <h2
                id="games-on-heading"
                className="text-3xl md:text-4xl font-bold mb-3 text-white"
              >
                Games We&apos;ll Have On
              </h2>
              <p className="text-slate-300 max-w-2xl mx-auto">
                Avalanche and Nuggets games on the TVs at Monaghan&apos;s today.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {upcomingTvGames.map((event, index) => (
                <article
                  key={`${event.id}-${event.startDateTime}-${index}`}
                  className="rounded-xl border border-slate-700 bg-slate-900/80 p-5 text-center"
                >
                  <p className="text-xs font-semibold uppercase tracking-wider text-amber-400 mb-2">
                    We&apos;ll have this game on
                  </p>
                  <h3 className="text-lg font-bold text-white mb-3">{event.title}</h3>
                  <p className="text-sm text-slate-300">
                    {new Date(event.startDateTime).toLocaleDateString('en-US', {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      timeZone: 'America/Denver',
                    })}
                    {' · '}
                    {new Date(event.startDateTime).toLocaleTimeString('en-US', {
                      hour: 'numeric',
                      minute: '2-digit',
                      timeZone: 'America/Denver',
                    })}
                  </p>
                </article>
              ))}
            </div>
            <div className="text-center mt-8">
              <Link
                href="/events#games-on"
                className="inline-flex items-center gap-2 text-amber-400 hover:text-amber-300 font-medium"
              >
                See all games on the events calendar
              </Link>
            </div>
          </div>
        </section>
      )}

      {/* Events Section */}
      <section id="events" aria-label="Events section" className="py-16 md:py-24 px-3 sm:px-4 md:px-6 lg:px-8 bg-white dark:bg-gray-900">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-12">
            <h2 className="text-4xl md:text-5xl font-bold mb-4 text-gray-900 dark:text-white">Upcoming Events</h2>
            <div className="w-24 h-1 bg-blue-600 dark:bg-blue-500 mx-auto mb-8"></div>
          </div>

          {upcomingEvents.length === 0 ? (
            <div className="text-center py-16">
              <div className="bg-blue-50 dark:bg-blue-950/30 border-2 border-blue-200 dark:border-blue-800 rounded-2xl p-12">
                <svg className="w-16 h-16 mx-auto mb-4 text-blue-400 dark:text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                <p className="text-blue-700 dark:text-blue-400 text-lg mb-2 font-semibold">No upcoming events</p>
                <p className="text-blue-600 dark:text-blue-500 text-sm">Check back soon for updates!</p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {upcomingEvents.map((event, index) => {
                const publicDescription = eventPublicDescription(event);
                return (
                <div
                  key={`${event.id}-${event.startDateTime}-${index}`}
                  className="bg-blue-50 dark:bg-blue-950/20 border-l-4 border-blue-500 dark:border-blue-400 rounded-lg p-6 shadow-md hover:shadow-lg transition-shadow duration-300 flex flex-col items-center justify-center text-center min-h-[200px]"
                >
                  <div className="flex flex-col items-center gap-3 mb-3">
                    <div className="flex-shrink-0 w-12 h-12 bg-blue-100 dark:bg-blue-900/50 rounded-lg flex items-center justify-center">
                      <svg className="w-6 h-6 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                    </div>
                    <div className="flex-1">
                      <h3 className="text-xl font-bold mb-2 text-gray-900 dark:text-white">{event.title}</h3>
                    </div>
                  </div>
                  {publicDescription && (
                    <p className="text-gray-700 dark:text-gray-300 mb-4 leading-relaxed text-sm">{publicDescription}</p>
                  )}
                  
                  <div className="space-y-2 pt-4 border-t border-blue-200 dark:border-blue-800 w-full">
                    <div className="flex items-center justify-center gap-2 text-blue-700 dark:text-blue-400 font-medium">
                      <svg className="w-4 h-4 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                      <span className="text-sm">
                        {new Date(event.startDateTime).toLocaleDateString('en-US', {
                          weekday: 'short',
                          month: 'short',
                          day: 'numeric',
                          timeZone: 'America/Denver',
                        })}
                      </span>
                    </div>
                    
                    <div className="flex items-center justify-center gap-2 text-blue-700 dark:text-blue-400 font-medium">
                      <svg className="w-4 h-4 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <span className="text-sm">
                        {new Date(event.startDateTime).toLocaleTimeString('en-US', {
                          hour: 'numeric',
                          minute: '2-digit',
                          timeZone: 'America/Denver',
                        })}
                        {event.endDateTime &&
                          ` - ${new Date(event.endDateTime).toLocaleTimeString('en-US', {
                            hour: 'numeric',
                            minute: '2-digit',
                            timeZone: 'America/Denver',
                          })}`}
                      </span>
                    </div>
                    
                    {event.venueArea && (
                      <div className="flex items-center justify-center gap-2 text-blue-700 dark:text-blue-400 font-medium">
                        <svg className="w-4 h-4 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                        </svg>
                        <span className="text-sm">{event.venueArea}</span>
                      </div>
                    )}
                  </div>
                </div>
                );
              })}
            </div>
          )}

          <div className="text-center mt-12 flex flex-wrap justify-center gap-4">
            <Link
              href="/events"
              className="group inline-flex items-center gap-2 px-6 py-3 bg-[var(--color-accent)] hover:bg-[var(--color-accent-dark)] text-white rounded-lg transition-all shadow-lg hover:shadow-xl hover:scale-105 cursor-pointer"
            >
              <span>View All Events</span>
              <svg className="w-5 h-5 group-hover:translate-x-1 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </Link>
            <Link
              href="/private-events"
              className="group inline-flex items-center gap-2 px-6 py-3 border-2 border-white/30 hover:border-white/50 bg-white/10 backdrop-blur-sm hover:bg-white/20 text-white rounded-lg transition-all shadow-lg hover:shadow-xl hover:scale-105 cursor-pointer"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
              </svg>
              <span>Private Events</span>
            </Link>
          </div>
        </div>
      </section>

      <Footer />
    </main>
  );
}
