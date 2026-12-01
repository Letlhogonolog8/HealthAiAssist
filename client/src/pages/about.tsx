import Navigation from "@/components/navigation";
import AboutAISection from "@/components/about-ai-section";
import Footer from "@/components/footer";
import { usePageTitle } from "@/lib/page-title";

interface AboutProps {
  onLoginSuccess: (user: any) => void;
}

export default function About({ onLoginSuccess }: AboutProps) {
  usePageTitle("About");
  // No extra top padding: the navigation is sticky, not fixed, so it already
  // takes its own space. The old `pt-16` left a 64px band above the heading.
  return (
    <div className="min-h-screen bg-slate-900">
      <Navigation onLoginSuccess={onLoginSuccess} solid />
      <main>
        <AboutAISection headingLevel="h1" />
      </main>
      <Footer />
    </div>
  );
}
