import { measure, measureAuth, rememberIntent } from '@/lib/analytics/client';
import React, { useState, useEffect } from 'react';
import type { GetStaticPaths, GetStaticProps } from 'next';
import { useRouter } from 'next/router';
import { NextSeo, ProductJsonLd, BreadcrumbJsonLd } from 'next-seo';
import TrekImage from '@/components/ui/TrekImage';
import { MapPin, Clock, TrendingUp, CheckCircle, ArrowRight } from 'lucide-react';
import { treks } from '@/data/treks';
import type { Trek } from '@/types/trek';
import GuideCard from '@/components/ui/GuideCard';
import GalleryPreview from '@/components/ui/GalleryPreview';
import TrekItinerary from '@/components/ui/TrekItinerary';
import BookingModal, { BookingFormData, BookingPreference } from '@/components/modals/booking/BookingModal'; // Adjust path if needed
import { useToast } from '@/context/ToastContext';
import { useAuth } from '@/context/AuthContext';

interface TrekDetailsPageProps {
    trek: Trek;
}

export const getStaticPaths: GetStaticPaths = () => ({
    paths: treks.map(trek => ({ params: { slug: trek.slug } })),
    fallback: false,
});

export const getStaticProps: GetStaticProps<TrekDetailsPageProps, { slug: string }> = ({ params }) => {
    const trek = treks.find(trek => trek.slug === params?.slug);
    return trek ? { props: { trek } } : { notFound: true };
};

const TrekDetailsPage = ({ trek }: TrekDetailsPageProps) => {
    const router = useRouter();
    const { showToast } = useToast();
    const { user } = useAuth();
    const [isBookingModalOpen, setIsBookingModalOpen] = useState(false);
    const [hasEnquired, setHasEnquired] = useState(false);
    const [bookingPreference, setBookingPreference] = useState<BookingPreference>({ type: 'general' });
    const [guidePage, setGuidePage] = useState(1);
    const ITEMS_PER_PAGE = 4;

    const canonicalUrl = `https://unchartedtravel.in/destinations/${trek.slug}`;
    const imageUrl = trek.image ? new URL(trek.image, 'https://unchartedtravel.in').href : undefined;

    // Pagination data
    const totalGuides = trek?.guides?.length || 0;
    const totalGuidePages = Math.ceil(totalGuides / ITEMS_PER_PAGE);
    const visibleGuides = trek?.guides?.slice((guidePage - 1) * ITEMS_PER_PAGE, guidePage * ITEMS_PER_PAGE);

    // Check for prior enquiry (only pending/confirmed are "active")
    useEffect(() => {
        const checkEnquiry = async () => {
            if (!user || !trek) return;
            const response = await fetch(`/api/submitBooking?trekTitle=${encodeURIComponent(trek.title)}`);
            if (response.ok) {
                const data = await response.json();
                setHasEnquired(data.hasEnquired);
            }
        };
        checkEnquiry();
    }, [user, trek]);

    // Check for pending booking after login or direct specific action
    useEffect(() => {
        const handleBookAction = async () => {
            if (router.isReady && user && router.query.action === 'book' && trek) {
                measureAuth('auth_returned', trek.slug);
                const providerType = router.query.providerType;
                if (providerType === 'guide' && typeof router.query.providerId === 'string') {
                    setBookingPreference({
                        type: providerType,
                        id: router.query.providerId,
                        name: typeof router.query.providerName === 'string' ? router.query.providerName : undefined,
                    });
                } else {
                    setBookingPreference({ type: 'general' });
                }
                // Perform a fresh check to be sure (state might not be ready)
                const response = await fetch(`/api/submitBooking?trekTitle=${encodeURIComponent(trek.title)}`);
                const data = response.ok ? await response.json() : { hasEnquired: false };

                if (data.hasEnquired) {
                    measure('already_pending');
                    setHasEnquired(true);
                    showToast('You already have an active request for this trek.', 'info');
                } else {
                    setIsBookingModalOpen(true);
                }

                // Clean up the query param
                const rest = { ...router.query };
                delete rest.action;
                delete rest.providerType;
                delete rest.providerId;
                delete rest.providerName;
                router.replace({
                    pathname: router.pathname,
                    query: rest,
                }, undefined, { shallow: true });
            }
        };

        handleBookAction();
    }, [router, router.isReady, user, router.query, trek, showToast]);

    const handleRequestInfo = async (id?: string, name?: string) => {
        const type = id ? 'guide' : 'general';
        measure('request_clicked', { detail: type, signedIn: Boolean(user) });
        setBookingPreference({ id, name, type });
        if (!user) {
            rememberIntent(trek.slug);
            let returnPath = `/destinations/${trek.slug}?action=book`;
            if (type !== 'general' && id) {
                returnPath += `&providerType=${encodeURIComponent(type)}&providerId=${encodeURIComponent(id)}&providerName=${encodeURIComponent(name || '')}`;
            }
            router.push(`/login?returnUrl=${encodeURIComponent(returnPath)}`);
            return;
        }
        setIsBookingModalOpen(true);
    };

    const handleBookingSubmit = async (data: BookingFormData): Promise<boolean> => {
        const page = '/destinations/' + trek.slug;
        measure('enquiry_submitted', { page });
        try {
            const response = await fetch('/api/submitBooking', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    ...data,
                    trekTitle: trek.title,
                }),
            });

            if (response.status === 201) measure('confirmation_received', { page });
            if (!response.ok) {
                if (response.status === 409) measure('already_pending', { page });
                else measure('submission_failed', {
                    page, detail: response.status === 400 ? 'validation' : response.status === 401 ? 'auth'
                        : response.status >= 500 ? 'server' : 'other',
                });
                showToast('Something went wrong. Please try again.', 'error');
                return false;
            }

            setHasEnquired(true); // Update UI immediately
            return true;
        } catch (error) {
            measure('submission_failed', { page, detail: 'network' });
            console.error(error);
            showToast('Something went wrong.', 'error');
            return false;
        }
    };

    return (
        <>
            <NextSeo
                title={trek.title}
                description={trek.overview?.substring(0, 160) || `Experience the breathtaking ${trek.title} in ${trek.location}.`}
                canonical={canonicalUrl}
                openGraph={{
                    url: canonicalUrl,
                    images: imageUrl ? [
                        {
                            url: imageUrl,
                            alt: trek.title,
                        }
                    ] : []
                }}
            />
            <BreadcrumbJsonLd
                itemListElements={[
                    { position: 1, name: 'Home', item: 'https://unchartedtravel.in/' },
                    { position: 2, name: 'Destinations', item: 'https://unchartedtravel.in/destinations' },
                    { position: 3, name: trek.title, item: canonicalUrl }
                ]}
            />
            <ProductJsonLd
                productName={trek.title}
                images={imageUrl ? [imageUrl] : undefined}
                description={trek.overview}
                brand="Uncharted Travel"
                offers={{
                    price: trek.price.replace(/[^0-9.-]+/g,""),
                    priceCurrency: 'INR',
                    availability: 'https://schema.org/InStock',
                    url: canonicalUrl,
                    seller: { name: 'Uncharted Travel' }
                }}
            />

            <main className="bg-slate-900 min-h-screen pb-24 text-white border-b border-slate-800">
                {/* Hero Section */}
                <section className="relative h-[70vh] min-h-[520px]">
                    <TrekImage
                        src={trek.image}
                        alt={trek.title}
                        fill
                        className={`object-cover ${trek.imagePosition === 'top' ? 'object-top' :
                                trek.imagePosition === 'bottom' ? 'object-bottom' :
                                    'object-center'
                            } ${trek.imageClassName || ''}`}
                        priority
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-900 from-10% via-slate-900/60 to-transparent pointer-events-none" />

                    <div className="absolute bottom-0 left-0 right-0 container mx-auto px-6 pb-12 z-10">
                        <div className="max-w-4xl">
                            <div className="flex items-center gap-2 text-yellow-400 mb-4 font-sans text-xs font-semibold uppercase tracking-wider">
                                <MapPin className="w-4 h-4 text-yellow-400" />
                                <span>{trek.location}</span>
                            </div>
                            <h1 className="font-display text-4xl sm:text-6xl md:text-7xl font-normal text-white mb-6 leading-tight">
                                {trek.title}
                            </h1>
                            <div className="flex flex-wrap gap-3 text-white/90">
                                <div className="flex items-center gap-2 bg-slate-800/80 backdrop-blur-md px-3.5 py-1.5 border border-slate-700 text-xs font-sans text-slate-200">
                                    <Clock className="w-3.5 h-3.5 text-yellow-400" />
                                    <span>{trek.duration}</span>
                                </div>
                                <div className="flex items-center gap-2 bg-slate-800/80 backdrop-blur-md px-3.5 py-1.5 border border-slate-700 text-xs font-sans text-slate-200">
                                    <TrendingUp className="w-3.5 h-3.5 text-yellow-400" />
                                    <span>{trek.difficulty}</span>
                                </div>
                                <div className="flex items-center gap-2 bg-slate-800/80 backdrop-blur-md px-3.5 py-1.5 border border-slate-700 text-xs font-sans text-slate-200">
                                    <span className="text-yellow-400 font-bold">Price:</span>
                                    <span className="font-bold text-white">{trek.price}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>

                {/* Content Layout */}
                <div className="container mx-auto px-6 mt-16 grid grid-cols-1 lg:grid-cols-3 gap-12 text-slate-300">

                    {/* Main Content */}
                    <div className="lg:col-span-2 space-y-14">
                        {/* Overview */}
                        <section>
                            <h2 className="font-display text-3xl font-normal text-white mb-4 border-l-4 border-yellow-400 pl-4" data-milestone="overview_seen">Overview</h2>
                            <p className="text-base sm:text-lg leading-relaxed text-slate-300 font-sans font-normal">
                                {trek.overview}
                            </p>
                        </section>

                        {/* Highlights */}
                        <section>
                            <h2 className="font-display text-3xl font-normal text-white mb-6 border-l-4 border-yellow-400 pl-4" data-milestone="highlights_seen">Highlights</h2>
                            <ul className="grid gap-3">
                                {trek.highlights?.map((highlight) => (
                                    <li key={highlight} className="flex items-start gap-4 p-4 bg-slate-800/70 border border-slate-700 hover:border-slate-600 transition-colors">
                                        <CheckCircle className="w-4 h-4 text-yellow-400 flex-shrink-0 mt-1" />
                                        <span className="text-sm font-sans text-slate-200">{highlight}</span>
                                    </li>
                                ))}
                            </ul>
                        </section>

                        {/* Itinerary */}
                        {trek.itinerary && trek.itinerary.length > 0 && (
                            <TrekItinerary itinerary={trek.itinerary} />
                        )}

                        {/* Gallery Preview */}
                        {trek.gallery && trek.gallery.length > 0 && (
                            <GalleryPreview
                                images={trek.gallery}
                                trekSlug={trek.slug}
                                trekTitle={trek.title}
                            />
                        )}

                        {/* Local Guides */}
                        {totalGuides > 0 && (
                            <section>
                                <h2 className="font-display text-3xl font-normal text-white mb-6 border-l-4 border-yellow-400 pl-4" data-milestone="guides_seen">Local Guides</h2>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    {visibleGuides.map((guide) => (
                                        <div key={guide.id} className="h-full">
                                            <GuideCard guide={guide} onBook={handleRequestInfo} />
                                        </div>
                                    ))}
                                </div>

                                {totalGuidePages > 1 && (
                                    <div className="flex justify-center items-center gap-4 mt-8">
                                        <button
                                            disabled={guidePage === 1}
                                            onClick={() => setGuidePage(p => p - 1)}
                                            className="px-4 py-2 border border-slate-700 bg-slate-800 text-xs font-sans uppercase tracking-wider text-slate-200 disabled:opacity-30 hover:border-slate-500 hover:bg-slate-700 transition-all cursor-pointer font-medium"
                                        >
                                            Previous
                                        </button>
                                        <span className="text-xs font-sans text-slate-400">Page {guidePage} of {totalGuidePages}</span>
                                        <button
                                            disabled={guidePage === totalGuidePages}
                                            onClick={() => setGuidePage(p => p + 1)}
                                            className="px-4 py-2 border border-slate-700 bg-slate-800 text-xs font-sans uppercase tracking-wider text-slate-200 disabled:opacity-30 hover:border-slate-500 hover:bg-slate-700 transition-all cursor-pointer font-medium"
                                        >
                                            Next
                                        </button>
                                    </div>
                                )}
                            </section>
                        )}
                    </div>

                    {/* Sidebar / CTA */}
                    <div className="lg:col-span-1 order-first lg:order-last mb-8 lg:mb-0">
                        <div className="lg:sticky lg:top-28 border border-slate-700 bg-slate-800/80 p-7 shadow-2xl">
                            <div className="hidden lg:block">
                                <span className="text-xs font-sans uppercase tracking-wider text-yellow-400 block mb-2 font-semibold">Trek Overview</span>
                                <h3 className="font-display text-2xl font-normal text-white mb-2">Book Your Trek</h3>
                                <p className="text-xs text-slate-400 mb-6 font-sans">Connect directly with vetted local guides.</p>

                                <div className="space-y-3 mb-8 text-xs font-sans">
                                    <div className="flex justify-between items-center py-2.5 border-b border-slate-700/60">
                                        <span className="text-slate-400">Duration</span>
                                        <span className="text-slate-200">{trek.duration}</span>
                                    </div>
                                    <div className="flex justify-between items-center py-2.5 border-b border-slate-700/60">
                                        <span className="text-slate-400">Difficulty</span>
                                        <span className="text-slate-200">{trek.difficulty}</span>
                                    </div>
                                    <div className="flex justify-between items-center py-2.5 border-b border-slate-700/60">
                                        <span className="text-slate-400" data-milestone="price_seen">Price</span>
                                        <span className="text-base text-yellow-400 font-bold">{trek.price}</span>
                                    </div>
                                </div>
                            </div>

                            {hasEnquired ? (
                                <button
                                    onClick={() => router.push('/dashboard')}
                                    className="w-full bg-yellow-400 text-slate-900 hover:bg-yellow-300 font-bold py-3.5 text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg font-sans"
                                >
                                    <span>View Enquiry</span>
                                    <ArrowRight className="w-4 h-4" />
                                </button>
                            ) : (
                                <button
                                    data-milestone="request_seen"
                                    onClick={() => handleRequestInfo()}
                                    className="w-full bg-yellow-400 text-slate-900 hover:bg-yellow-300 font-bold py-3.5 text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg font-sans"
                                >
                                    <span>Request Trek Info</span>
                                    <ArrowRight className="w-4 h-4" />
                                </button>
                            )}

                            <p className="mt-4 text-xs font-sans text-center text-slate-400">
                                Zero booking fee &middot; Direct guide contact
                            </p>
                        </div>
                    </div>
                </div>
            </main>

            <BookingModal
                isOpen={isBookingModalOpen}
                onClose={() => setIsBookingModalOpen(false)}
                trekTitle={trek.title}
                bookingPreference={bookingPreference}
                onSubmit={handleBookingSubmit}
            />
        </>
    );
};

export default TrekDetailsPage;
