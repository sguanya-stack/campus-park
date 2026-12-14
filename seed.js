const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

// 📍 Real Seattle South Lake Union capacity and price lookup (consolidated data)
const seattleLocations = [
  { 
    name: "Amazon Spheres Garage", address: "2111 7th Ave, Seattle", 
    zone: "South Lake Union", total: 1000, ev: 50, price: 9.99 // ChargePoint core area, large capacity
  },
  { 
    name: "Whole Foods SLU Garage", address: "2200 Westlake Ave, Seattle", 
    zone: "Westlake Ave", total: 400, ev: 15, price: 11.49 // commercial complex, mid-range price
  },
  { 
    name: "Northeastern University SLU Lot", address: "401 Terry Ave N, Seattle", 
    zone: "Terry Ave", total: 250, ev: 12, price: 13.99 // campus-only parking
  },
  { 
    name: "MOHAI Museum Parking", address: "860 Terry Ave N, Seattle", 
    zone: "Terry Ave", total: 150, ev: 4, price: 10.00 // public parking near the museum
  },
  { 
    name: "Westlake Hub Garage", address: "320 Westlake Ave N, Seattle", 
    zone: "Westlake Ave", total: 350, ev: 12, price: 4.99 // office hub
  },
  { 
    name: "Mercer Street Open Lot", address: "500 Mercer St, Seattle", 
    zone: "Mercer St", total: 80, ev: 2, price: 15.00 // open-air surface lot, small capacity
  },
  { 
    name: "Fairview Ave N Lot", address: "1165 Fairview Ave N, Seattle", 
    zone: "Fairview Ave N", total: 100, ev: 2, price: 9.00 // small to mid-size surface parking
  },
  { 
    name: "Boren Ave Garage", address: "1055 Boren Ave N, Seattle", 
    zone: "Boren Ave N", total: 300, ev: 10, price: 6.99 // garage under an office/retail building
  },
  { 
    name: "Terry Ave North Parking", address: "434 Terry Ave N, Seattle", 
    zone: "Terry Ave", total: 200, ev: 8, price: 8.00 // mid-size garage
  },
  { 
    name: "Valley St Street Parking", address: "800 Valley St, Seattle", 
    zone: "Valley St", total: 50, ev: 0, price: 5.99 // street parking, no EV chargers
  }
];

async function main() {
  console.log('🚀 Starting precise data seeding with real Seattle capacities...');

  await prisma.parkingSpot.deleteMany({});
  console.log('🧹 Cleared all messy legacy data (No more Level 1/2/3 duplicates).');

  const spotsToCreate = seattleLocations.map(loc => {
    // 💥 Realistic morning-rush simulation: 20% of lots are completely full
    const isFull = Math.random() < 0.20;
    
    // otherwise simulate only a few free spots left (at most 10% of the total)
    const available = isFull ? 0 : Math.floor(Math.random() * (loc.total * 0.10)) + 1; 

    return {
      name: loc.name,
      address: loc.address,
      zone: loc.zone,
      totalSpots: loc.total,             // real physical capacity
      availableSpots: available,         // simulated number of bookable spots at the morning rush
      pricePerHour: loc.price,
      priceText: `$${loc.price.toFixed(2)}/hr`,
      isEV: loc.ev > 0,                  // infer whether to show the EV badge from the ev count
      status: available > 0 ? 'active' : 'full' // switch status automatically when full
    };
  });

  const result = await prisma.parkingSpot.createMany({
    data: spotsToCreate,
    skipDuplicates: true,
  });

  console.log(`🎉 Successfully seeded ${result.count} consolidated, high-quality Seattle locations!`);
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error('❌ Seeding failed:', e);
    await prisma.$disconnect();
    process.exit(1);
  });
