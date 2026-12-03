"use client";

import SiteNav from "@/components/SiteNav";
import Footer from "@/components/Footer";
import AsciiScene from "@/components/AsciiScene";
import HeroSection from "@/components/HeroSection";
import AboutSection from "@/components/AboutSection";
import WorkSection from "@/components/WorkSection";
import WritingSection from "@/components/WritingSection";
import InterestsSection from "@/components/InterestsSection";
import GameTeaser from "@/components/GameTeaser";
import ResourcesSection from "@/components/ResourcesSection";
import ContactSection from "@/components/ContactSection";
import { pageShellClassName } from "@/lib/layout";

const Index = () => {
  return (
    <>
      <SiteNav />
      <AsciiScene />
      <main className={`${pageShellClassName} pb-20 pt-12`}>
        <HeroSection />
        <WorkSection />
        <AboutSection />
        <WritingSection />
        <InterestsSection />
        <GameTeaser />
        <ResourcesSection />
        <ContactSection />
        <Footer />
      </main>
    </>
  );
};

export default Index;
